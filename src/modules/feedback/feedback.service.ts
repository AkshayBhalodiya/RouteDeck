import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { FeedbackStatus, FeedbackType } from '../../common/enums';
import { Feedback, FeedbackDocument } from '../../database/schemas/feedback.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { AuditService } from '../admin/audit.service';
import { CreateFeedbackDto, ListFeedbackQueryDto, UpdateFeedbackDto } from './dto/feedback.dto';

/** At most this many feedback messages per user in FEEDBACK_WINDOW_MS (on top of the per-IP throttle). */
export const FEEDBACK_PER_WINDOW = 5;
const FEEDBACK_WINDOW_MS = 60 * 60 * 1000;

@Injectable()
export class FeedbackService {
  constructor(
    @InjectModel(Feedback.name)
    private readonly feedbackModel: Model<FeedbackDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly auditService: AuditService,
  ) {}

  async create(userId: string, dto: CreateFeedbackDto) {
    const recent = await this.feedbackModel.countDocuments({
      userId,
      createdAt: { $gte: new Date(Date.now() - FEEDBACK_WINDOW_MS) },
    });
    if (recent >= FEEDBACK_PER_WINDOW) {
      throw new HttpException(
        {
          message: `You can send up to ${FEEDBACK_PER_WINDOW} messages per hour. Please try again later.`,
          code: 'RATE_LIMITED',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const doc = await this.feedbackModel.create({
      userId,
      type: dto.type,
      message: dto.message,
      rating: dto.rating ?? null,
      screen: dto.screen || null,
      appVersion: dto.appVersion || null,
      device: dto.device || null,
    });
    return this.toUserView(doc);
  }

  /** The user's own feedback, newest first, with its status (staff notes stay hidden). */
  async listMine(userId: string, page = 1, limit = 20) {
    const filter = { userId };
    const [rows, total] = await Promise.all([
      this.feedbackModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.feedbackModel.countDocuments(filter),
    ]);
    return { data: rows.map((r) => this.toUserView(r)), meta: buildPaginationMeta(page, limit, total) };
  }

  private toUserView(doc: FeedbackDocument) {
    return {
      id: doc._id,
      type: doc.type,
      message: doc.message,
      rating: doc.rating,
      status: doc.status,
      createdAt: doc.createdAt,
    };
  }

  // ---------- admin ----------

  async list(query: ListFeedbackQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const filter: Record<string, any> = {};
    if (query.status) filter.status = query.status;
    if (query.type) filter.type = query.type;

    const [rows, total] = await Promise.all([
      this.feedbackModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.feedbackModel.countDocuments(filter),
    ]);
    const userIds = [...new Set(rows.flatMap((r) => [r.userId, r.handledBy]).filter(Boolean))] as string[];
    const users = await this.userModel.find({ _id: { $in: userIds } }).select('email displayName').lean().exec();
    const byId = new Map(users.map((u: any) => [u._id, u]));
    const data = rows.map((r) => {
      const sender: any = byId.get(r.userId);
      const handler: any = r.handledBy ? byId.get(r.handledBy) : null;
      return {
        ...(r.toJSON() as any),
        userEmail: sender?.email ?? null,
        userName: sender?.displayName ?? null,
        handledByEmail: handler?.email ?? null,
      };
    });
    return { data, meta: buildPaginationMeta(page, limit, total) };
  }

  /** Counts per status, per type within one status (NEW by default), and the average rating. */
  async summary(status: FeedbackStatus = FeedbackStatus.NEW) {
    const [byStatus, byType, rating] = await Promise.all([
      this.feedbackModel.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      this.feedbackModel.aggregate([{ $match: { status } }, { $group: { _id: '$type', n: { $sum: 1 } } }]),
      this.feedbackModel.aggregate([
        { $match: { rating: { $ne: null } } },
        { $group: { _id: null, avg: { $avg: '$rating' }, n: { $sum: 1 } } },
      ]),
    ]);
    const statuses = Object.fromEntries(Object.values(FeedbackStatus).map((s) => [s, 0]));
    byStatus.forEach((x) => (statuses[x._id] = x.n));
    const types = Object.fromEntries(Object.values(FeedbackType).map((t) => [t, 0]));
    byType.forEach((x) => (types[x._id] = x.n));
    return {
      status,
      byStatus: statuses,
      byType: types,
      rating: { average: rating[0] ? Math.round(rating[0].avg * 10) / 10 : null, count: rating[0]?.n ?? 0 },
    };
  }

  async update(id: string, dto: UpdateFeedbackDto, actorId?: string) {
    const before = await this.feedbackModel.findById(id).lean().exec();
    if (!before) throw new NotFoundException('Feedback not found');
    const reopening = dto.status === FeedbackStatus.NEW;
    const doc = await this.feedbackModel
      .findByIdAndUpdate(
        id,
        {
          status: dto.status,
          ...(dto.adminNote !== undefined ? { adminNote: dto.adminNote || null } : {}),
          handledAt: reopening ? null : new Date(),
          handledBy: reopening ? null : actorId ?? null,
        },
        { new: true },
      )
      .exec();
    if (!doc) throw new NotFoundException('Feedback not found');
    if (actorId) {
      await this.auditService.log({
        actorId,
        action: `FEEDBACK_${dto.status}`,
        targetType: 'FEEDBACK',
        targetId: id,
        targetLabel: doc.message.slice(0, 60),
        details: { type: doc.type, adminNote: doc.adminNote },
        changes: [{ field: 'status', from: before.status, to: doc.status }],
      });
    }
    return doc.toJSON();
  }
}
