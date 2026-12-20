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
import { isPlacePublic, PlaceReportStatus, PlaceReportType } from '../../common/enums';
import { fieldError } from '../../common/utils/validation.util';
import {
  PlaceReport,
  PlaceReportDocument,
} from '../../database/schemas/place-report.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { AuditService } from '../admin/audit.service';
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
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly auditService: AuditService,
  ) {}

  async create(userId: string, placeId: string, dto: CreatePlaceReportDto) {
    const place = await this.placeModel.findById(placeId).select('status publishState').exec();
    if (!isPlacePublic(place)) {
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
    const userIds = [...new Set(reports.flatMap((r) => [r.userId, r.resolvedBy]).filter(Boolean))] as string[];
    const [places, users] = await Promise.all([
      this.placeModel.find({ _id: { $in: placeIds } }).select('name slug status').lean().exec(),
      this.userModel.find({ _id: { $in: userIds } }).select('email').lean().exec(),
    ]);
    const placeById = new Map(places.map((p: any) => [p._id, p]));
    const emails = new Map(users.map((u: any) => [u._id, u.email]));
    const data = reports.map((r) => {
      const place: any = placeById.get(r.placeId);
      return {
        ...(r.toJSON() as any),
        placeName: place?.name ?? null,
        placeSlug: place?.slug ?? null,
        placeStatus: place?.status ?? null,
        reporterEmail: emails.get(r.userId) ?? null,
        resolvedByEmail: r.resolvedBy ? emails.get(r.resolvedBy) ?? null : null,
      };
    });
    return { data, meta: buildPaginationMeta(page, limit, total) };
  }

  /** Counts for the queue's filters: reports per status, and per type within one status (OPEN by default). */
  async summary(status: PlaceReportStatus = PlaceReportStatus.OPEN) {
    const [byStatus, byType] = await Promise.all([
      this.reportModel.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      this.reportModel.aggregate([{ $match: { status } }, { $group: { _id: '$type', n: { $sum: 1 } } }]),
    ]);
    const statuses = Object.fromEntries(Object.values(PlaceReportStatus).map((s) => [s, 0]));
    byStatus.forEach((x) => (statuses[x._id] = x.n));
    const types = Object.fromEntries(Object.values(PlaceReportType).map((t) => [t, 0]));
    byType.forEach((x) => (types[x._id] = x.n));
    return { status, byStatus: statuses, byType: types };
  }

  async update(reportId: string, dto: UpdatePlaceReportDto, actorId?: string) {
    const before = await this.reportModel.findById(reportId).lean().exec();
    if (!before) throw new NotFoundException('Report not found');
    const reopening = dto.status === PlaceReportStatus.OPEN;
    const report = await this.reportModel
      .findByIdAndUpdate(
        reportId,
        {
          status: dto.status,
          ...(dto.adminNote !== undefined ? { adminNote: dto.adminNote } : {}),
          resolvedAt: reopening ? null : new Date(),
          resolvedBy: reopening ? null : actorId ?? null,
        },
        { new: true },
      )
      .exec();
    if (!report) throw new NotFoundException('Report not found');
    if (actorId) {
      // Logged against the place, so it shows in the place's history next to the fix.
      const place = await this.placeModel.findById(report.placeId).select('name').lean().exec();
      const action = reopening ? 'PLACE_REPORT_REOPENED' : `PLACE_REPORT_${dto.status}`;
      await this.auditService.log({
        actorId,
        action,
        targetType: 'PLACE',
        targetId: report.placeId,
        targetLabel: (place as any)?.name,
        details: { reportId, type: report.type, message: report.message, adminNote: report.adminNote },
        changes: [{ field: 'report.status', from: before.status, to: report.status }],
      });
    }
    return report.toJSON();
  }
}
