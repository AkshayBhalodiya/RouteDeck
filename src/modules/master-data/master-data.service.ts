import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PLACE_CATEGORY_LABELS,
  PLACE_FACILITY_LABELS,
  PLACE_TAG_LABELS,
} from '../../common/constants/place-meta';
import { fieldError } from '../../common/utils/validation.util';
import {
  MasterDataItem,
  MasterDataItemDocument,
  MasterDataKind,
} from '../../database/schemas/master-data.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  CreateMasterDataDto,
  MASTER_VALUE_PATTERN,
  UpdateMasterDataDto,
} from './dto/master-data.dto';

/** The built-in lists, created on first start so existing places stay valid. */
const DEFAULTS: Record<MasterDataKind, Record<string, string>> = {
  [MasterDataKind.CATEGORY]: PLACE_CATEGORY_LABELS,
  [MasterDataKind.TAG]: PLACE_TAG_LABELS,
  [MasterDataKind.FACILITY]: PLACE_FACILITY_LABELS,
};

/** Place field that stores each kind. */
export const MASTER_FIELD: Record<MasterDataKind, 'category' | 'tags' | 'facilities'> = {
  [MasterDataKind.CATEGORY]: 'category',
  [MasterDataKind.TAG]: 'tags',
  [MasterDataKind.FACILITY]: 'facilities',
};

const KIND_NAME: Record<MasterDataKind, string> = {
  [MasterDataKind.CATEGORY]: 'category',
  [MasterDataKind.TAG]: 'tag',
  [MasterDataKind.FACILITY]: 'facility',
};

/** How long a server instance trusts its in-memory copy (other instances may have written). */
const CACHE_TTL_MS = 30_000;

export interface MasterOption {
  value: string;
  label: string;
  icon?: string;
}

@Injectable()
export class MasterDataService implements OnModuleInit {
  private readonly logger = new Logger(MasterDataService.name);
  private cache: { at: number; items: MasterDataItem[] } | null = null;

  constructor(
    @InjectModel(MasterDataItem.name)
    private readonly itemModel: Model<MasterDataItemDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
  ) {}

  /** Seeding of built-in values started at boot; reads wait for it. */
  private seeding: Promise<void> | null = null;

  onModuleInit() {
    // Not awaited, so a cold start doesn't wait for a database round trip before serving.
    this.seeding = this.ensureDefaults().catch((err: any) => {
      this.logger.warn(`Could not seed place master data: ${err?.message || err}`);
    });
  }

  /** Inserts built-in values that are missing. Never overwrites admin edits. */
  async ensureDefaults() {
    const ops = (Object.keys(DEFAULTS) as MasterDataKind[]).flatMap((kind) =>
      Object.entries(DEFAULTS[kind]).map(([value, label], i) => ({
        updateOne: {
          filter: { kind, value },
          update: { $setOnInsert: { kind, value, label, active: true, sortOrder: (i + 1) * 10, icon: null } },
          upsert: true,
        },
      })),
    );
    // Mongoose applies schema defaults (including the uuid _id) on upsert inserts.
    await this.itemModel.bulkWrite(ops, { ordered: false });
    this.cache = null;
  }

  private async all(): Promise<MasterDataItem[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.cache.items;
    if (this.seeding) await this.seeding;
    const items = await this.itemModel.find({}).sort({ kind: 1, sortOrder: 1, label: 1 }).lean().exec();
    this.cache = { at: Date.now(), items: items as any };
    return this.cache.items;
  }

  /** Active values as `{ value, label, icon }`, in display order (for /meta/place-enums). */
  async options(kind: MasterDataKind): Promise<MasterOption[]> {
    return (await this.all())
      .filter((i) => i.kind === kind && i.active)
      .map((i) => ({ value: i.value, label: i.label, ...(i.icon ? { icon: i.icon } : {}) }));
  }

  async list(kind?: MasterDataKind, withUsage = false) {
    if (this.seeding) await this.seeding;
    const filter = kind ? { kind } : {};
    const items = await this.itemModel.find(filter).sort({ kind: 1, sortOrder: 1, label: 1 }).exec();
    const data = items.map((i) => i.toJSON() as Record<string, any>);
    if (withUsage) {
      const kinds = kind ? [kind] : (Object.values(MasterDataKind) as MasterDataKind[]);
      const usage = new Map<string, number>();
      for (const k of kinds) {
        const field = MASTER_FIELD[k];
        const rows = await this.placeModel.aggregate([
          ...(field === 'category' ? [] : [{ $unwind: `$${field}` }]),
          { $group: { _id: `$${field}`, n: { $sum: 1 } } },
        ]);
        rows.forEach((r: any) => usage.set(`${k}:${r._id}`, r.n));
      }
      data.forEach((d) => (d.usageCount = usage.get(`${d.kind}:${d.value}`) || 0));
    }
    return data;
  }

  async create(dto: CreateMasterDataDto) {
    const value = dto.value || this.codeFromLabel(dto.label);
    if (!MASTER_VALUE_PATTERN.test(value)) {
      throw fieldError('value', 'value could not be made from the label; enter one, e.g. STREET_FOOD');
    }
    const exists = await this.itemModel.exists({ kind: dto.kind, value });
    if (exists) throw new ConflictException(`A ${KIND_NAME[dto.kind]} with value ${value} already exists`);
    let sortOrder = dto.sortOrder;
    if (sortOrder === undefined) {
      const last = await this.itemModel.findOne({ kind: dto.kind }).sort({ sortOrder: -1 }).select('sortOrder').exec();
      sortOrder = (last?.sortOrder || 0) + 10;
    }
    const created = await this.itemModel.create({
      kind: dto.kind,
      value,
      label: dto.label.trim(),
      icon: dto.icon?.trim() || null,
      active: dto.active ?? true,
      sortOrder,
    });
    this.cache = null;
    return created.toJSON();
  }

  async update(id: string, dto: UpdateMasterDataDto) {
    const existing = await this.itemModel.findById(id).exec();
    if (!existing) throw new NotFoundException('Master data item not found');
    const before = existing.toObject();
    if (dto.label !== undefined) existing.label = dto.label.trim();
    if (dto.icon !== undefined) existing.icon = dto.icon.trim() || null;
    if (dto.active !== undefined) existing.active = dto.active;
    if (dto.sortOrder !== undefined) existing.sortOrder = dto.sortOrder;
    await existing.save();
    this.cache = null;
    const changes = (['label', 'icon', 'active', 'sortOrder'] as const)
      .filter((f) => (before as any)[f] !== (existing as any)[f])
      .map((f) => ({ field: f, from: (before as any)[f] ?? null, to: (existing as any)[f] ?? null }));
    return { item: existing.toJSON(), changes };
  }

  /** Deletes a value no place uses. Used values must be deactivated instead. */
  async remove(id: string) {
    const existing = await this.itemModel.findById(id).exec();
    if (!existing) throw new NotFoundException('Master data item not found');
    const field = MASTER_FIELD[existing.kind];
    const used = await this.placeModel.countDocuments({ [field]: existing.value });
    if (used > 0) {
      throw new ConflictException(
        `${used} place(s) use ${existing.value}. Turn it off instead, or change those places first`,
      );
    }
    await existing.deleteOne();
    this.cache = null;
    return { id, deleted: true, kind: existing.kind, value: existing.value, label: existing.label };
  }

  /**
   * Checks place values against the master lists. New values must exist and be active;
   * values the place already had may stay even if they were turned off since.
   * Returns an error message, or null when everything is fine.
   */
  async check(kind: MasterDataKind, values: string[], alreadyOnPlace: string[] = []): Promise<string | null> {
    if (!values.length) return null;
    const items = (await this.all()).filter((i) => i.kind === kind);
    const byValue = new Map(items.map((i) => [i.value, i]));
    const keep = new Set(alreadyOnPlace);
    const unknown = values.filter((v) => !byValue.has(v));
    const inactive = values.filter((v) => byValue.has(v) && !byValue.get(v)!.active && !keep.has(v));
    const field = MASTER_FIELD[kind];
    if (unknown.length) {
      const allowed = items.filter((i) => i.active).map((i) => i.value);
      return `${field} has unknown value${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}. Use one of: ${allowed.join(', ')}`;
    }
    if (inactive.length) {
      return `${field} value${inactive.length > 1 ? 's' : ''} ${inactive.join(', ')} ${inactive.length > 1 ? 'are' : 'is'} turned off in master data`;
    }
    return null;
  }

  /** Like `check`, but throws a 400 field error. */
  async assertValid(kind: MasterDataKind, values: string[], alreadyOnPlace: string[] = []) {
    const msg = await this.check(kind, values, alreadyOnPlace);
    if (msg) throw fieldError(MASTER_FIELD[kind], msg);
  }

  /** Active values for one kind (used in import help sheets). */
  async activeValues(kind: MasterDataKind): Promise<string[]> {
    return (await this.options(kind)).map((o) => o.value);
  }

  private codeFromLabel(label: string) {
    return label
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/&/g, ' AND ')
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'N$1')
      .slice(0, 50);
  }
}
