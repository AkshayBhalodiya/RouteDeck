import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { PlaceReportStatus, PlaceReportType, PlaceStatus } from '../../common/enums';
import { fieldError } from '../../common/utils/validation.util';
import {
  PlaceReport,
  PlaceReportDocument,
} from '../../database/schemas/place-report.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  CreatePlaceReportDto,
  ListPlaceReportsQueryDto,
  UpdatePlaceReportDto,
} from './dto/place-report.dto';

/** At most this many reports per user in REPORT_WINDOW_MS (on top of the per-IP throttle). */
export const REPORTS_PER_WINDOW = 5;
const REPORT_WINDOW_MS = 60 * 60 * 1000;
/** The same user can't report the same place for the same reason again within a day. */
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class PlaceReportsService {
  constructor(
    @InjectModel(PlaceReport.name)
    private readonly reportModel: Model<PlaceReportDocument>,
    @InjectModel(Place.name)
    private readonly placeModel: Model<PlaceDocument>,
  ) {}

  async create(userId: string, placeId: string, dto: CreatePlaceReportDto) {
    const place = await this.placeModel.findById(placeId).select('status').exec();
    if (!place || place.status === PlaceStatus.INACTIVE) {
      throw new NotFoundException('Place not found');
    }
    const message = dto.message?.trim() || '';
    if (dto.type === PlaceReportType.OTHER && !message) {
      throw fieldError('message', 'message is required when type is OTHER');
    }

    const now = Date.now();
    const recent = await this.reportModel.countDocuments({
      userId,
      createdAt: { $gte: new Date(now - REPORT_WINDOW_MS) },
    });
    if (recent >= REPORTS_PER_WINDOW) {
      throw new HttpException(
        {
          message: `You can send up to ${REPORTS_PER_WINDOW} reports per hour. Please try again later.`,
          code: 'RATE_LIMITED',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const duplicate = await this.reportModel.exists({
      userId,
      placeId,
      type: dto.type,
      createdAt: { $gte: new Date(now - DUPLICATE_WINDOW_MS) },
    });
    if (duplicate) {
      throw new ConflictException({
        message: 'You already reported this problem for this place today',
        code: 'DUPLICATE_REPORT',
      });
    }

    const report = await this.reportModel.create({
      placeId,
      userId,
      type: dto.type,
      message,
    });
    return {
      id: report._id,
      placeId,
      type: report.type,
      message: report.message,
      status: report.status,
      createdAt: report.createdAt,
    };
  }

  // ---------- admin ----------

  async list(query: ListPlaceReportsQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const filter: Record<string, any> = {};
    if (query.status) filter.status = query.status;
    if (query.type) filter.type = query.type;
    if (query.placeId) filter.placeId = query.placeId;

    const [reports, total] = await Promise.all([
      this.reportModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.reportModel.countDocuments(filter),
    ]);
    const placeIds = [...new Set(reports.map((r) => r.placeId))];
    const places = await this.placeModel.find({ _id: { $in: placeIds } }).select('name').exec();
    const names = new Map(places.map((p) => [p._id, p.name]));
    const data = reports.map((r) => ({
      ...(r.toJSON() as any),
      placeName: names.get(r.placeId) ?? null,
    }));
    return { data, meta: buildPaginationMeta(page, limit, total) };
  }

  async update(reportId: string, dto: UpdatePlaceReportDto) {
    const report = await this.reportModel
      .findByIdAndUpdate(
        reportId,
        {
          status: dto.status,
          ...(dto.adminNote !== undefined ? { adminNote: dto.adminNote } : {}),
          resolvedAt: dto.status === PlaceReportStatus.OPEN ? null : new Date(),
        },
        { new: true },
      )
      .exec();
    if (!report) throw new NotFoundException('Report not found');
    return report.toJSON();
  }
}
