import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import * as ExcelJS from 'exceljs';
import { Model } from 'mongoose';
import { Destination, DestinationDocument } from '../../database/schemas/destination.schema';
import { normalizeMedia } from '../../database/schemas/place-normalize';
import { placeCompleteness } from '../places/place-quality';

export type ExportEntity = 'places' | 'hours' | 'prices';
export const EXPORT_ENTITIES: ExportEntity[] = ['places', 'hours', 'prices'];

/**
 * Columns match the import templates (admin-import.service.ts), so an export can be
 * edited and imported again: places with ?mode=update, hours and prices as they are.
 * Columns after the import columns are for reading only and are ignored on import.
 */
const PLACE_COLUMNS = [
  'name', 'slug', 'destinationSlug', 'destinationId', 'category', 'description', 'address', 'latitude', 'longitude',
  'images', 'imageCaptions', 'imageCredits', 'rating', 'reviewCount', 'shortDescription', 'tags', 'facilities', 'tips',
  'rules', 'isFree', 'minVisitMinutes', 'maxVisitMinutes', 'openingHours', 'website', 'phone', 'email', 'contactInfo',
  'bookingUrl', 'status', 'statusNote', 'publishState',
  'bestTimeOfDay', 'bestMonths', 'peakMonths', 'avoidMonths', 'avoidReason', 'bestTimeNote',
  'busyHours', 'quietHours', 'busyDays', 'crowdNote',
  // read only
  'id', 'lastVerifiedAt', 'completeness', 'missingSections', 'updatedAt',
];
const HOURS_COLUMNS = ['placeSlug', 'day', 'date', 'closed', 'open', 'close', 'note', 'timezone', 'hoursNote', 'placeName'];
const PRICE_COLUMNS = ['placeSlug', 'isFree', 'label', 'amount', 'currency', 'feeNote', 'placeName'];

const TEXT_COLUMNS = ['date', 'open', 'close', 'busyHours', 'quietHours', 'slug', 'placeSlug', 'phone', 'lastVerifiedAt', 'updatedAt'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthNames = (list: any) => (Array.isArray(list) ? list.map((m: number) => MONTHS[m - 1]).filter(Boolean).join('|') : '');
const ranges = (list: any) => (Array.isArray(list) ? list.map((r: any) => `${r.from}-${r.to}`).join('|') : '');
const iso = (d: any) => (d ? new Date(d).toISOString() : '');
const join = (list: any) => (Array.isArray(list) ? list.join('|') : '');

@Injectable()
export class AdminExportService {
  constructor(
    @InjectModel(Destination.name) private readonly destinationModel: Model<DestinationDocument>,
  ) {}

  async build(entity: ExportEntity, places: Record<string, any>[], format: 'xlsx' | 'csv') {
    let columns: string[];
    let rows: Record<string, any>[];
    if (entity === 'places') {
      const destIds = [...new Set(places.map((p) => p.destinationId))];
      const dests = await this.destinationModel.find({ _id: { $in: destIds } }).select('slug').lean().exec();
      const slugOf = new Map(dests.map((d: any) => [d._id, d.slug]));
      columns = PLACE_COLUMNS;
      rows = places.map((p) => this.placeRow(p, slugOf.get(p.destinationId)));
    } else if (entity === 'hours') {
      columns = HOURS_COLUMNS;
      rows = places.flatMap((p) => this.hoursRows(p));
    } else {
      columns = PRICE_COLUMNS;
      rows = places.flatMap((p) => this.priceRows(p));
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `routedeck-${entity}-${stamp}.${format}`;
    return { ...(await this.write(entity, columns, rows, format)), filename, rows: rows.length };
  }

  private placeRow(p: Record<string, any>, destSlug?: string) {
    const media = normalizeMedia(p.media?.length ? p.media : (p.images || []).map((url: string) => ({ url })));
    const contact = p.contactInfo && typeof p.contactInfo === 'object' ? p.contactInfo : {};
    const legacyContact = typeof p.contactInfo === 'string' ? p.contactInfo : '';
    const hours =
      p.openingHours && typeof p.openingHours === 'object' && Object.keys(p.openingHours).length
        ? JSON.stringify(p.openingHours)
        : '';
    const c = placeCompleteness(p);
    const best = p.bestTimeToVisit && typeof p.bestTimeToVisit === 'object' ? p.bestTimeToVisit : {};
    return {
      name: p.name,
      slug: p.slug,
      destinationSlug: destSlug || '',
      destinationId: p.destinationId,
      category: p.category,
      description: p.description || '',
      address: p.address || '',
      latitude: p.latitude,
      longitude: p.longitude,
      images: media.map((m) => m.url).join('|'),
      // Captions and credits line up with images; empty when no image has one.
      imageCaptions: media.some((m) => m.caption) ? media.map((m) => m.caption || '').join('|') : '',
      imageCredits: media.some((m) => m.credit) ? media.map((m) => m.credit || '').join('|') : '',
      rating: p.rating ?? '',
      reviewCount: p.reviewCount ?? '',
      shortDescription: p.shortDescription || '',
      tags: join(p.tags),
      facilities: join(p.facilities),
      tips: join(p.tips),
      rules: join(p.rules),
      isFree: typeof p.entryFee?.isFree === 'boolean' ? (p.entryFee.isFree ? 'TRUE' : 'FALSE') : '',
      minVisitMinutes: p.visitDuration?.minMinutes ?? '',
      maxVisitMinutes: p.visitDuration?.maxMinutes ?? '',
      openingHours: hours,
      website: contact.website || p.website || '',
      phone: contact.phone || '',
      email: contact.email || '',
      contactInfo: legacyContact,
      bookingUrl: p.bookingUrl || '',
      status: p.status,
      statusNote: p.statusNote || '',
      publishState: p.publishState || 'PUBLISHED',
      bestTimeOfDay: join(best.timeOfDay),
      bestMonths: monthNames(best.months),
      peakMonths: monthNames(best.peakMonths),
      avoidMonths: monthNames(best.avoidMonths),
      avoidReason: best.avoidReason || '',
      bestTimeNote: best.note || '',
      busyHours: ranges(best.busyHours),
      quietHours: ranges(best.quietHours),
      busyDays: join(best.busyDays),
      crowdNote: best.crowdNote || '',
      id: p._id,
      lastVerifiedAt: iso(p.lastVerifiedAt),
      completeness: `${c.score}/${c.total}`,
      missingSections: c.missing.join('|'),
      updatedAt: iso(p.updatedAt),
    };
  }

  private hoursRows(p: Record<string, any>) {
    const h = p.openingHours && typeof p.openingHours === 'object' ? p.openingHours : {};
    const rows: Record<string, any>[] = [];
    const base = { placeSlug: p.slug, placeName: p.name };
    const extra = () =>
      rows.length === 0 ? { timezone: h.timezone || '', hoursNote: h.note || '' } : { timezone: '', hoursNote: '' };
    for (const w of h.weekly || []) {
      if (w.closed) rows.push({ ...base, day: w.day, date: '', closed: 'TRUE', open: '', close: '', note: '', ...extra() });
      for (const period of w.periods || []) {
        rows.push({ ...base, day: w.day, date: '', closed: '', open: period.open, close: period.close, note: '', ...extra() });
      }
    }
    for (const d of h.specialDays || []) {
      if (d.closed) rows.push({ ...base, day: '', date: d.date, closed: 'TRUE', open: '', close: '', note: d.note || '', ...extra() });
      (d.periods || []).forEach((period: any, i: number) =>
        rows.push({ ...base, day: '', date: d.date, closed: '', open: period.open, close: period.close, note: i === 0 ? d.note || '' : '', ...extra() }),
      );
    }
    return rows;
  }

  private priceRows(p: Record<string, any>) {
    const fee = p.entryFee;
    if (!fee || typeof fee.isFree !== 'boolean') return [];
    const base = { placeSlug: p.slug, placeName: p.name };
    const prices = fee.prices || [];
    if (!prices.length) {
      return [{ ...base, isFree: fee.isFree ? 'TRUE' : 'FALSE', label: '', amount: '', currency: '', feeNote: fee.note || '' }];
    }
    return prices.map((x: any, i: number) => ({
      ...base,
      isFree: i === 0 ? (fee.isFree ? 'TRUE' : 'FALSE') : '',
      label: x.label,
      amount: x.amount,
      currency: x.currency,
      feeNote: i === 0 ? fee.note || '' : '',
    }));
  }

  private async write(sheet: string, columns: string[], rows: Record<string, any>[], format: 'xlsx' | 'csv') {
    if (format === 'csv') {
      const esc = (v: any) => {
        let s = String(v ?? '');
        // Stop spreadsheet apps from running a cell as a formula.
        if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d/.test(s)) s = `'${s}`;
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))];
      return { buffer: Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8'), contentType: 'text/csv; charset=utf-8' };
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(sheet);
    ws.columns = columns.map((c) => ({ header: c, key: c, width: Math.min(40, Math.max(12, c.length + 4)) }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    TEXT_COLUMNS.forEach((c) => columns.includes(c) && (ws.getColumn(c).numFmt = '@'));
    rows.forEach((r) => ws.addRow(r));
    return {
      buffer: Buffer.from(await wb.xlsx.writeBuffer()),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
}
