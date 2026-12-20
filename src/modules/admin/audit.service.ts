import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { buildPaginationMeta } from '../../common/dto/pagination.dto';
import { escapeRegex } from '../../common/utils/validation.util';
import { AuditLog, AuditLogDocument } from '../../database/schemas/audit-log.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';

export interface AuditEntry {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  targetLabel?: string;
  details?: Record<string, any> | null;
  changes?: { field: string; from: any; to: any }[];
}

export interface AuditQuery {
  page?: number;
  limit?: number;
  targetType?: string;
  targetId?: string;
  actorId?: string;
  action?: string;
  q?: string;
}

/** Longest string kept in a change value; longer text is cut so one edit can't bloat the log. */
const MAX_VALUE_CHARS = 4000;

const trimValue = (v: any): any => {
  if (typeof v === 'string') return v.length > MAX_VALUE_CHARS ? `${v.slice(0, MAX_VALUE_CHARS)}…` : v;
  if (v && typeof v === 'object' && JSON.stringify(v).length > MAX_VALUE_CHARS * 4) {
    return { truncated: true, preview: JSON.stringify(v).slice(0, MAX_VALUE_CHARS) };
  }
  return v;
};

/** Writes and reads the admin audit trail: who changed what, and when. */
@Injectable()
export class AuditService {
  constructor(
    @InjectModel(AuditLog.name) private readonly auditLogModel: Model<AuditLogDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  async log(entry: AuditEntry) {
    const actor = await this.userModel.findById(entry.actorId).select('email role').lean().exec();
    await this.auditLogModel.create({
      actorId: entry.actorId,
      actorEmail: (actor as any)?.email,
      actorRole: (actor as any)?.role,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      targetLabel: entry.targetLabel,
      details: entry.details || null,
      changes: entry.changes?.length
        ? entry.changes.map((c) => ({ field: c.field, from: trimValue(c.from), to: trimValue(c.to) }))
        : undefined,
    });
  }

  async list(query: AuditQuery) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const filter: Record<string, any> = {};
    if (query.targetType) filter.targetType = query.targetType;
    if (query.targetId) filter.targetId = query.targetId;
    if (query.actorId) filter.actorId = query.actorId;
    if (query.action) filter.action = query.action;
    if (query.q?.trim()) {
      const rx = { $regex: escapeRegex(query.q.trim()), $options: 'i' };
      filter.$or = [{ actorEmail: rx }, { action: rx }, { targetLabel: rx }, { targetId: rx }];
    }
    const [logs, total] = await Promise.all([
      this.auditLogModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.auditLogModel.countDocuments(filter),
    ]);

    // Older entries have no actorEmail: look the users up.
    const missing = [...new Set(logs.filter((l) => !l.actorEmail).map((l) => l.actorId))];
    const users = missing.length
      ? await this.userModel.find({ _id: { $in: missing } }).select('email role').lean().exec()
      : [];
    const byId = new Map(users.map((u: any) => [u._id, u]));

    return {
      data: logs.map((l) => {
        const json: Record<string, any> = l.toJSON();
        if (!json.actorEmail && byId.has(l.actorId)) json.actorEmail = (byId.get(l.actorId) as any).email;
        return json;
      }),
      meta: buildPaginationMeta(page, limit, total),
    };
  }
}
