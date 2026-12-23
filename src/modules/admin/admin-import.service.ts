import { BadRequestException, Injectable } from '@nestjs/common';
import { dateStatus } from '../trips/trip-date-status';
import { InjectModel } from '@nestjs/mongoose';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import * as ExcelJS from 'exceljs';
import { Model } from 'mongoose';
import {
  DestinationType,
  EntityStatus,
  InvitationStatus,
  ItineraryItemType,
  PlacePublishState,
  PlaceStatus,
  TimeOfDay,
  TripRole,
  TripStatus,
  WeekDay,
} from '../../common/enums';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import {
  ItineraryDay,
  ItineraryDayDocument,
} from '../../database/schemas/itinerary-day.schema';
import {
  ItineraryItem,
  ItineraryItemDocument,
} from '../../database/schemas/itinerary-item.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  TripMember,
  TripMemberDocument,
} from '../../database/schemas/trip-member.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { CreateDestinationDto } from '../destinations/dto/destinations.dto';
import { cleanSeason } from '../destinations/destinations.service';
import { CreatePlaceDto, UpdatePlaceDto } from '../places/dto/places.dto';
import { PlacesService } from '../places/places.service';
import { MasterDataKind } from '../../database/schemas/master-data.schema';
import { MasterDataService } from '../master-data/master-data.service';

export type ImportEntity = 'destinations' | 'places' | 'trips' | 'itineraries' | 'hours' | 'prices';

export const IMPORT_ENTITIES: ImportEntity[] = [
  'destinations',
  'places',
  'trips',
  'itineraries',
  'hours',
  'prices',
];

export const MAX_IMPORT_ROWS = 2000;

type CellValue = string | number | boolean | Date | null;
type RawRow = Record<string, CellValue>;

export interface ImportRowResult {
  row: number; // spreadsheet row number (header = 1)
  status: 'created' | 'updated' | 'valid' | 'skipped' | 'error';
  message?: string;
  id?: string;
  label?: string;
}

export interface ImportSummary {
  entity: ImportEntity;
  dryRun: boolean;
  totalRows: number;
  created: number;
  updated: number;
  valid: number;
  skipped: number;
  failed: number;
  rows: ImportRowResult[];
}

/**
 * Column definitions per entity. The first entry is the canonical field name
 * (also used as the template header); the rest are accepted aliases.
 * Header matching ignores case, spaces, dashes and underscores.
 */
const COLUMNS: Record<ImportEntity, Record<string, string[]>> = {
  destinations: {
    name: ['name', 'destination', 'destinationname'],
    slug: ['slug'],
    type: ['type', 'destinationtype'],
    countryCode: ['countrycode', 'country'],
    parentSlug: ['parentslug', 'parent'],
    parentDestinationId: ['parentdestinationid', 'parentid'],
    description: ['description'],
    latitude: ['latitude', 'lat'],
    longitude: ['longitude', 'lng', 'lon', 'long'],
    timezone: ['timezone', 'tz'],
    localCurrency: ['localcurrency', 'currency'],
    imageUrl: ['imageurl', 'image'],
    images: ['images', 'imageurls', 'gallery'],
    popularityScore: ['popularityscore', 'popularity'],
    featured: ['featured'],
    status: ['status'],
    bestMonths: ['bestmonths', 'besttime', 'besttimetovisit'],
    peakMonths: ['peakmonths', 'peakseason', 'busymonths'],
    avoidMonths: ['avoidmonths', 'monthstoavoid', 'worstmonths'],
    avoidReason: ['avoidreason', 'whyavoid'],
    seasonNote: ['seasonnote', 'besttimenote'],
  },
  places: {
    name: ['name', 'placename', 'place'],
    slug: ['slug'],
    destinationSlug: ['destinationslug', 'destination'],
    destinationId: ['destinationid'],
    category: ['category', 'type'],
    description: ['description'],
    address: ['address'],
    latitude: ['latitude', 'lat'],
    longitude: ['longitude', 'lng', 'lon', 'long'],
    images: ['images', 'imageurls', 'image', 'imageurl', 'gallery'],
    imageCaptions: ['imagecaptions', 'captions'],
    imageCredits: ['imagecredits', 'credits', 'imagecredit', 'credit'],
    rating: ['rating'],
    reviewCount: ['reviewcount', 'reviews'],
    shortDescription: ['shortdescription', 'summary', 'tagline'],
    tags: ['tags'],
    facilities: ['facilities', 'amenities'],
    tips: ['tips'],
    rules: ['rules'],
    isFree: ['isfree', 'free', 'freeentry'],
    minVisitMinutes: ['minvisitminutes', 'visitminminutes', 'mindurationminutes'],
    maxVisitMinutes: ['maxvisitminutes', 'visitmaxminutes', 'maxdurationminutes'],
    openingHours: ['openinghours', 'hours', 'timings'],
    website: ['website', 'url'],
    phone: ['phone', 'contactphone'],
    email: ['email', 'contactemail'],
    contactInfo: ['contactinfo', 'contact'],
    bookingUrl: ['bookingurl', 'tickets', 'ticketurl'],
    status: ['status'],
    statusNote: ['statusnote'],
    publishState: ['publishstate', 'publish', 'workflow'],
    bestTimeOfDay: ['besttimeofday', 'timeofday'],
    bestMonths: ['bestmonths', 'months'],
    peakMonths: ['peakmonths', 'peakseason', 'busymonths'],
    avoidMonths: ['avoidmonths', 'monthstoavoid', 'worstmonths'],
    avoidReason: ['avoidreason', 'whyavoid'],
    bestTimeNote: ['besttimenote', 'visitnote'],
    busyHours: ['busyhours', 'peakhours', 'crowdedhours'],
    quietHours: ['quiethours', 'offpeakhours', 'offhours'],
    busyDays: ['busydays', 'crowdeddays', 'peakdays'],
    crowdNote: ['crowdnote'],
  },
  hours: {
    placeSlug: ['placeslug', 'slug', 'place'],
    day: ['day', 'weekday'],
    date: ['date', 'specialdate'],
    closed: ['closed'],
    open: ['open', 'opens', 'opentime'],
    close: ['close', 'closes', 'closetime'],
    note: ['note', 'daynote'],
    timezone: ['timezone', 'tz'],
    hoursNote: ['hoursnote', 'generalnote'],
  },
  prices: {
    placeSlug: ['placeslug', 'slug', 'place'],
    isFree: ['isfree', 'free'],
    label: ['label', 'ticket', 'pricelabel'],
    amount: ['amount', 'price'],
    currency: ['currency'],
    feeNote: ['feenote', 'note'],
  },
  trips: {
    name: ['name', 'tripname', 'trip'],
    ownerEmail: ['owneremail', 'email', 'useremail'],
    ownerId: ['ownerid', 'userid'],
    destinationSlug: ['destinationslug', 'destination'],
    destinationId: ['destinationid'],
    startDate: ['startdate', 'start', 'from'],
    endDate: ['enddate', 'end', 'to'],
    budgetAmount: ['budgetamount', 'budget'],
    budgetCurrency: ['budgetcurrency', 'currency'],
    travelersCount: ['travelerscount', 'travellerscount', 'travelers', 'travellers'],
    status: ['status'],
    description: ['description'],
  },
  itineraries: {
    tripId: ['tripid'],
    tripName: ['tripname', 'trip'],
    dayNumber: ['daynumber', 'day', 'dayno'],
    dayTitle: ['daytitle'],
    dayDate: ['daydate', 'date'],
    dayDescription: ['daydescription'],
    itemName: ['itemname', 'activity', 'item', 'name', 'place'],
    itemType: ['itemtype', 'type'],
    placeSlug: ['placeslug'],
    startTime: ['starttime'],
    endTime: ['endtime'],
    durationMinutes: ['durationminutes', 'duration'],
    locationName: ['locationname', 'location'],
    latitude: ['latitude', 'lat'],
    longitude: ['longitude', 'lng', 'lon'],
    description: ['description', 'itemdescription'],
    notes: ['notes'],
    estimatedCost: ['estimatedcost', 'cost'],
    currency: ['currency'],
  },
};

const TEMPLATE_SAMPLES: Record<ImportEntity, Record<string, any>[]> = {
  hours: [
    { placeSlug: 'fort-aguada', day: 'MON', date: '', closed: '', open: '09:30', close: '13:00', note: '', timezone: 'Asia/Kolkata', hoursNote: 'Last entry 17:30' },
    { placeSlug: 'fort-aguada', day: 'MON', date: '', closed: '', open: '14:00', close: '18:00', note: '', timezone: '', hoursNote: '' },
    { placeSlug: 'fort-aguada', day: 'TUE', date: '', closed: 'TRUE', open: '', close: '', note: '', timezone: '', hoursNote: '' },
    { placeSlug: 'fort-aguada', day: '', date: '2027-01-26', closed: 'TRUE', open: '', close: '', note: 'Republic Day', timezone: '', hoursNote: '' },
  ],
  prices: [
    { placeSlug: 'fort-aguada', isFree: 'FALSE', label: 'Indian adult', amount: 50, currency: 'INR', feeNote: 'Camera fee ₹25' },
    { placeSlug: 'fort-aguada', isFree: '', label: 'Foreign adult', amount: 300, currency: 'INR', feeNote: '' },
    { placeSlug: 'baga-beach', isFree: 'TRUE', label: '', amount: '', currency: '', feeNote: '' },
  ],
  destinations: [
    {
      name: 'Goa',
      slug: 'goa',
      type: 'STATE',
      countryCode: 'IN',
      parentSlug: '',
      parentDestinationId: '',
      description: 'Popular coastal destination in India',
      latitude: 15.2993,
      longitude: 74.124,
      timezone: 'Asia/Kolkata',
      localCurrency: 'INR',
      imageUrl: 'https://cdn.example.com/goa.jpg',
      images: 'https://cdn.example.com/goa-1.jpg|https://cdn.example.com/goa-2.jpg',
      popularityScore: 95,
      featured: 'TRUE',
      status: 'ACTIVE',
      bestMonths: 'Nov|Dec|Jan|Feb',
      peakMonths: 'Dec|Jan',
      avoidMonths: 'Jun|Jul|Aug',
      avoidReason: 'Monsoon: heavy rain, rough sea, many shacks closed',
      seasonNote: 'Christmas and New Year week is the busiest and dearest',
    },
  ],
  places: [
    {
      name: 'Baga Beach',
      slug: 'baga-beach',
      destinationSlug: 'goa',
      destinationId: '',
      category: 'BEACH',
      description: 'Popular beach in North Goa',
      address: 'Baga, North Goa, India',
      latitude: 15.5553,
      longitude: 73.7517,
      images: 'https://cdn.example.com/baga-1.jpg|https://cdn.example.com/baga-2.jpg',
      imageCaptions: 'Sunset|Shacks',
      imageCredits: '© Jane Doe|CC BY 4.0 John Roe',
      rating: 4.4,
      reviewCount: 3200,
      shortDescription: 'Lively beach known for water sports and shacks',
      tags: 'BEACH|WATER_SPORTS|NIGHTLIFE',
      facilities: 'PARKING|RESTROOM|FOOD_INSIDE',
      tips: 'Visit early to avoid crowds|Carry sunscreen',
      rules: '',
      isFree: 'TRUE',
      minVisitMinutes: 60,
      maxVisitMinutes: 180,
      openingHours: 'Open 24 hours',
      website: '',
      phone: '',
      email: '',
      contactInfo: '',
      bookingUrl: '',
      status: 'ACTIVE',
      statusNote: '',
      publishState: 'PUBLISHED',
      bestTimeOfDay: 'MORNING|EVENING',
      bestMonths: 'Nov|Dec|Jan|Feb',
      peakMonths: 'Dec|Jan',
      avoidMonths: 'Jun|Jul|Aug',
      avoidReason: 'Monsoon: swimming not allowed',
      bestTimeNote: '',
      busyHours: '16:00-19:00',
      quietHours: '07:00-10:00',
      busyDays: 'SAT|SUN',
      crowdNote: 'Packed at sunset on weekends',
    },
    {
      name: 'Fort Aguada',
      slug: 'fort-aguada',
      destinationSlug: 'goa',
      destinationId: '',
      category: 'HISTORICAL_PLACE',
      description: '17th-century Portuguese fort and lighthouse',
      address: 'Candolim, Goa, India',
      latitude: 15.4925,
      longitude: 73.7735,
      images: '',
      imageCaptions: '',
      imageCredits: '',
      rating: 4.5,
      reviewCount: 1800,
      shortDescription: '17th-century Portuguese fort with a lighthouse',
      tags: 'HISTORY|ARCHITECTURE|PHOTOGRAPHY|SUNSET',
      facilities: 'PARKING|RESTROOM',
      tips: 'Best at sunset',
      rules: 'No drones',
      isFree: 'FALSE',
      minVisitMinutes: 45,
      maxVisitMinutes: 90,
      openingHours: '{"weekly":[{"day":"MON","periods":[{"open":"09:30","close":"18:00"}]},{"day":"TUE","periods":[{"open":"09:30","close":"18:00"}]}],"note":"Last entry 17:30"}',
      website: '',
      phone: '+91 832 000 0000',
      email: '',
      contactInfo: '',
      bookingUrl: '',
      status: 'ACTIVE',
      statusNote: '',
      publishState: 'PUBLISHED',
      bestTimeOfDay: 'EVENING',
      bestMonths: '',
      peakMonths: '',
      avoidMonths: '',
      avoidReason: '',
      bestTimeNote: 'Sunset over the sea',
      busyHours: '',
      quietHours: '',
      busyDays: '',
      crowdNote: '',
    },
  ],
  trips: [
    {
      name: 'Goa Beach Getaway',
      ownerEmail: 'traveler@example.com',
      ownerId: '',
      destinationSlug: 'goa',
      destinationId: '',
      startDate: '2027-01-10',
      endDate: '2027-01-14',
      budgetAmount: 50000,
      budgetCurrency: 'INR',
      travelersCount: 2,
      status: 'PLANNING',
      description: 'Relaxing beach holiday',
    },
  ],
  itineraries: [
    {
      tripId: '<trip id>',
      tripName: '',
      dayNumber: 1,
      dayTitle: 'Explore North Goa',
      dayDate: '2027-01-10',
      dayDescription: '',
      itemName: 'Baga Beach',
      itemType: 'PLACE',
      placeSlug: 'baga-beach',
      startTime: '09:00',
      endTime: '12:00',
      durationMinutes: 180,
      locationName: 'Baga, Goa',
      latitude: 15.5553,
      longitude: 73.7517,
      description: 'Morning at the beach',
      notes: '',
      estimatedCost: 0,
      currency: 'INR',
    },
    {
      tripId: '<trip id>',
      tripName: '',
      dayNumber: 1,
      dayTitle: 'Explore North Goa',
      dayDate: '2027-01-10',
      dayDescription: '',
      itemName: 'Fort Aguada',
      itemType: 'ACTIVITY',
      placeSlug: 'fort-aguada',
      startTime: '15:00',
      endTime: '17:00',
      durationMinutes: 120,
      locationName: 'Candolim, Goa',
      latitude: 15.4925,
      longitude: 73.7735,
      description: '',
      notes: 'Carry water',
      estimatedCost: 100,
      currency: 'INR',
    },
  ],
};

const normalizeHeader = (h: string) =>
  String(h || '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const pad = (n: number) => String(n).padStart(2, '0');

@Injectable()
export class AdminImportService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(Trip.name) private readonly tripModel: Model<TripDocument>,
    @InjectModel(TripMember.name)
    private readonly tripMemberModel: Model<TripMemberDocument>,
    @InjectModel(ItineraryDay.name)
    private readonly dayModel: Model<ItineraryDayDocument>,
    @InjectModel(ItineraryItem.name)
    private readonly itemModel: Model<ItineraryItemDocument>,
    private readonly placesService: PlacesService,
    private readonly masterData: MasterDataService,
  ) {}

  // ==================== TEMPLATES ====================

  async buildTemplate(
    entity: ImportEntity,
    format: 'csv' | 'xlsx',
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const headers = Object.keys(COLUMNS[entity]);
    const samples = TEMPLATE_SAMPLES[entity];

    if (format === 'csv') {
      const esc = (v: any) => {
        const s = String(v ?? '');
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = [
        headers.join(','),
        ...samples.map((s) => headers.map((h) => esc(s[h])).join(',')),
      ];
      return {
        buffer: Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8'),
        filename: `routedeck-${entity}-template.csv`,
        contentType: 'text/csv; charset=utf-8',
      };
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(entity);
    ws.columns = headers.map((h) => ({
      header: h,
      key: h,
      width: Math.max(14, h.length + 4),
    }));
    ws.getRow(1).font = { bold: true };
    samples.forEach((s) => ws.addRow(s));
    // Keep date/time columns as text so Excel doesn't reformat them.
    ['startDate', 'endDate', 'dayDate', 'startTime', 'endTime', 'date', 'open', 'close'].forEach((key) => {
      if (headers.includes(key)) ws.getColumn(key).numFmt = '@';
    });

    const help = wb.addWorksheet('Help');
    help.columns = [
      { header: 'Column', key: 'col', width: 24 },
      { header: 'Notes', key: 'note', width: 90 },
    ];
    help.getRow(1).font = { bold: true };
    (await this.helpRows(entity)).forEach((r) => help.addRow(r));

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return {
      buffer,
      filename: `routedeck-${entity}-template.xlsx`,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  private async helpRows(entity: ImportEntity): Promise<{ col: string; note: string }[]> {
    if (entity === 'destinations') {
      return [
        { col: 'name', note: 'Required.' },
        { col: 'slug', note: 'Optional. Generated from name when empty. Must be unique.' },
        { col: 'type', note: `Required. One of: ${Object.values(DestinationType).join(', ')}` },
        { col: 'countryCode', note: 'Required. 2-letter ISO code, e.g. IN.' },
        { col: 'parentSlug / parentDestinationId', note: 'Optional parent destination (slug may refer to a row earlier in the same file).' },
        { col: 'latitude / longitude', note: 'Required numbers.' },
        { col: 'timezone', note: 'Optional, default UTC. e.g. Asia/Kolkata' },
        { col: 'localCurrency', note: 'Optional, default USD. 3-letter code.' },
        { col: 'images', note: 'Optional. Multiple URLs separated by | or ;' },
        { col: 'featured', note: 'Optional. TRUE/FALSE, yes/no, 1/0' },
        { col: 'status', note: `Optional. ${Object.values(EntityStatus).join(', ')}` },
        { col: 'bestMonths / peakMonths / avoidMonths', note: 'Optional. Best months to go, busiest months, months not to go. Names or numbers separated by |, e.g. Oct|Nov|Dec or 10|11|12. A month cannot be both best and to avoid.' },
        { col: 'avoidReason', note: 'Optional. Why to avoid those months, e.g. "Very hot, above 42°C".' },
        { col: 'seasonNote', note: 'Optional. Anything else about when to go.' },
      ];
    }
    if (entity === 'places') {
      const [categories, tags, facilities] = await Promise.all([
        this.masterData.activeValues(MasterDataKind.CATEGORY),
        this.masterData.activeValues(MasterDataKind.TAG),
        this.masterData.activeValues(MasterDataKind.FACILITY),
      ]);
      return [
        { col: 'name', note: 'Required.' },
        { col: 'slug', note: 'Optional. Generated from name when empty. Must be unique.' },
        { col: 'destinationSlug / destinationId', note: 'Required (one of). The destination this place belongs to.' },
        { col: 'category', note: `Required. One of: ${categories.join(', ')}` },
        { col: 'latitude / longitude', note: 'Required numbers.' },
        { col: 'images', note: 'Optional. Multiple URLs separated by | or ;' },
        { col: 'imageCaptions / imageCredits', note: 'Optional. One per image, in the same order, separated by |. When imageCredits is filled, every image needs a credit (photographer or licence).' },
        { col: 'rating', note: 'Optional. 0 to 5.' },
        { col: 'reviewCount', note: 'Optional whole number.' },
        { col: 'shortDescription', note: 'Optional. One line, up to 200 characters.' },
        { col: 'tags', note: `Optional. Separate with |. One of: ${tags.join(', ')}` },
        { col: 'facilities', note: `Optional. Separate with |. One of: ${facilities.join(', ')}` },
        { col: 'tips / rules', note: 'Optional. Separate items with |' },
        { col: 'isFree', note: 'Optional. TRUE/FALSE. Detailed prices can be added in the admin API.' },
        { col: 'minVisitMinutes / maxVisitMinutes', note: 'Optional. Typical visit length in minutes.' },
        { col: 'openingHours', note: 'Optional. Plain text (saved as a note) or JSON: {"weekly":[{"day":"MON","periods":[{"open":"09:00","close":"18:00"}]}],"note":"..."}' },
        { col: 'phone / email', note: 'Optional contact details.' },
        { col: 'bookingUrl', note: 'Optional ticket/booking link.' },
        { col: 'status', note: `Optional. ${Object.values(PlaceStatus).join(', ')} (INACTIVE hides the place)` },
        { col: 'statusNote', note: 'Optional, e.g. "Closed for restoration till 15 Jan".' },
        { col: 'publishState', note: `Optional, default PUBLISHED. One of: ${Object.values(PlacePublishState).join(', ')}. Only PUBLISHED places are shown in the app.` },
        { col: 'bestTimeOfDay', note: `Optional. Separate with |. One of: ${Object.values(TimeOfDay).join(', ')}` },
        { col: 'bestMonths / peakMonths / avoidMonths', note: 'Optional. Best months, busiest months, months not to go. Names or numbers separated by |, e.g. Oct|Nov or 10|11. A month cannot be both best and to avoid.' },
        { col: 'avoidReason / bestTimeNote', note: 'Optional. Why to avoid those months; any other note on when to go.' },
        { col: 'busyHours / quietHours', note: 'Optional. Most and least crowded hours, local 24-hour time, separated by |, e.g. 10:30-13:00|16:00-18:00' },
        { col: 'busyDays', note: `Optional. Most crowded days, separated by |. One of: ${Object.values(WeekDay).join(', ')}` },
        { col: 'crowdNote', note: 'Optional, e.g. "Tour buses arrive around 11:00".' },
        { col: '(update mode)', note: 'With ?mode=update, filled best-time and crowd cells replace just those parts; empty cells keep what is saved.' },
      ];
    }
    if (entity === 'hours') {
      return [
        { col: 'placeSlug', note: 'Required. The place whose hours are replaced. All rows of a place are read together.' },
        { col: 'day', note: 'MON, TUE, WED, THU, FRI, SAT or SUN for the weekly hours. Leave empty on special-day rows.' },
        { col: 'date', note: 'YYYY-MM-DD for a special day or holiday closure. Leave empty on weekly rows.' },
        { col: 'closed', note: 'TRUE for a day that is closed all day (leave open/close empty).' },
        { col: 'open / close', note: 'HH:mm (24h). One row per period: two rows for the same day = two periods. close earlier than open = past midnight.' },
        { col: 'note', note: 'Optional, special days only, e.g. "Republic Day".' },
        { col: 'timezone / hoursNote', note: 'Optional, read from the first row of the place that has them. Empty keeps the current values.' },
        { col: 'Replace rule', note: 'The weekly hours and special days of each place in the file are replaced by the rows in the file. Days not listed become "hours not set".' },
      ];
    }
    if (entity === 'prices') {
      return [
        { col: 'placeSlug', note: 'Required. The place whose entry fee is replaced. All rows of a place are read together.' },
        { col: 'isFree', note: 'TRUE on a single row with no label = free entry. Otherwise worked out from the amounts.' },
        { col: 'label / amount / currency', note: 'One row per price, e.g. "Foreign adult", 300, INR. Currency defaults to the destination currency.' },
        { col: 'feeNote', note: 'Optional, read from the first row of the place that has it, e.g. "Camera fee ₹25".' },
      ];
    }
    if (entity === 'trips') {
      return [
        { col: 'name', note: 'Required.' },
        { col: 'ownerEmail / ownerId', note: 'Required (one of). The user who owns the trip.' },
        { col: 'destinationSlug / destinationId', note: 'Required (one of).' },
        { col: 'startDate / endDate', note: 'Required. YYYY-MM-DD. endDate must be on or after startDate.' },
        { col: 'budgetAmount', note: 'Optional, default 0.' },
        { col: 'budgetCurrency', note: 'Optional, default USD.' },
        { col: 'travelersCount', note: 'Optional, default 1.' },
        { col: 'status', note: `Optional. One of: ${Object.values(TripStatus).join(', ')}` },
      ];
    }
    return [
      { col: 'tripId / tripName', note: 'Required unless importing from a trip\'s Manage dialog. tripName must match exactly one trip.' },
      { col: 'dayNumber', note: 'Required. Day is created if it does not exist yet.' },
      { col: 'dayTitle', note: 'Optional. Used when creating the day (default "Day N").' },
      { col: 'dayDate', note: 'Optional. YYYY-MM-DD.' },
      { col: 'itemName', note: 'Optional. Leave empty to only create the day; otherwise one item per row.' },
      { col: 'placeSlug', note: 'Optional. Links the item to an existing place (its name, location and coordinates fill in empty columns).' },
      { col: 'itemType', note: `Optional, default ACTIVITY. One of: ${Object.values(ItineraryItemType).join(', ')}` },
      { col: 'startTime / endTime', note: 'Optional. HH:mm (24h).' },
      { col: 'estimatedCost / currency', note: 'Optional. currency defaults to the trip budget currency.' },
    ];
  }

  // ==================== FILE PARSING ====================

  async parseFile(file: Express.Multer.File): Promise<RawRow[]> {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Please upload a non-empty CSV or Excel file');
    }
    const name = (file.originalname || '').toLowerCase();
    let matrix: CellValue[][];
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
      matrix = this.parseCsv(file.buffer.toString('utf8'));
    } else if (name.endsWith('.xlsx')) {
      matrix = await this.parseXlsx(file.buffer);
    } else {
      throw new BadRequestException(
        'Unsupported file type. Upload a .csv or .xlsx file (old .xls files must be re-saved as .xlsx)',
      );
    }

    if (matrix.length < 2) {
      throw new BadRequestException('The file needs a header row and at least one data row');
    }
    const headers = matrix[0].map((h) => normalizeHeader(String(h ?? '')));
    const rows: RawRow[] = [];
    for (let i = 1; i < matrix.length; i++) {
      const cells = matrix[i];
      if (!cells || cells.every((c) => c === null || String(c).trim() === '')) {
        continue;
      }
      const row: RawRow = { __row: i + 1 };
      headers.forEach((h, idx) => {
        if (h) row[h] = cells[idx] ?? null;
      });
      rows.push(row);
    }
    if (rows.length === 0) {
      throw new BadRequestException('No data rows found in the file');
    }
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `Too many rows (${rows.length}). The limit is ${MAX_IMPORT_ROWS} per file`,
      );
    }
    return rows;
  }

  private parseCsv(text: string): CellValue[][] {
    text = text.replace(/^\uFEFF/, '');
    // Auto-detect delimiter from the header line (comma, semicolon or tab).
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    const counts = [',', ';', '\t'].map((d) => ({
      d,
      n: firstLine.split(d).length,
    }));
    const delim = counts.sort((a, b) => b.n - a.n)[0].d;

    const rows: CellValue[][] = [];
    let row: CellValue[] = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
        continue;
      }
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(field);
        field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field !== '' || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  private async parseXlsx(buffer: Buffer): Promise<CellValue[][]> {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buffer as any);
    } catch {
      throw new BadRequestException('Could not read the Excel file. Is it a valid .xlsx?');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BadRequestException('The Excel file has no worksheets');

    const matrix: CellValue[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const out: CellValue[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        out[col - 1] = this.cellToValue(cell.value);
      });
      matrix[rowNumber - 1] = out;
    });
    for (let i = 0; i < matrix.length; i++) if (!matrix[i]) matrix[i] = [];
    return matrix;
  }

  private cellToValue(v: ExcelJS.CellValue): CellValue {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      return v;
    }
    const obj: any = v;
    if ('result' in obj) return this.cellToValue(obj.result); // formula
    if ('richText' in obj) return obj.richText.map((r: any) => r.text).join('');
    if ('text' in obj) return String(obj.text); // hyperlink
    if ('error' in obj) return null;
    return String(v);
  }

  // ==================== VALUE HELPERS ====================

  private pick(entity: ImportEntity, raw: RawRow): Record<string, CellValue> {
    const out: Record<string, CellValue> = {};
    for (const [field, aliases] of Object.entries(COLUMNS[entity])) {
      for (const a of aliases) {
        if (a in raw && raw[a] !== null && String(raw[a]).trim() !== '') {
          out[field] = raw[a];
          break;
        }
      }
    }
    return out;
  }

  private str(v: CellValue | undefined): string | undefined {
    if (v === null || v === undefined) return undefined;
    if (v instanceof Date) return v.toISOString();
    const s = String(v).trim();
    return s === '' ? undefined : s;
  }

  private num(v: CellValue | undefined, field: string): number | undefined {
    if (v === null || v === undefined || String(v).trim() === '') return undefined;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
    if (!Number.isFinite(n)) throw new Error(`${field} must be a number`);
    return n;
  }

  private bool(v: CellValue | undefined, field: string): boolean | undefined {
    if (v === null || v === undefined || String(v).trim() === '') return undefined;
    if (typeof v === 'boolean') return v;
    const s = String(v).trim().toLowerCase();
    if (['true', 'yes', 'y', '1'].includes(s)) return true;
    if (['false', 'no', 'n', '0'].includes(s)) return false;
    throw new Error(`${field} must be TRUE or FALSE`);
  }

  private enumVal<T extends Record<string, string>>(
    v: CellValue | undefined,
    e: T,
    field: string,
  ): T[keyof T] | undefined {
    const s = this.str(v);
    if (!s) return undefined;
    const key = s.toUpperCase().replace(/[\s-]+/g, '_');
    const values = Object.values(e) as string[];
    if (!values.includes(key)) {
      throw new Error(`${field} must be one of: ${values.join(', ')}`);
    }
    return key as T[keyof T];
  }

  /** Accepts Excel dates, YYYY-MM-DD, YYYY/MM/DD and DD-MM-YYYY / DD/MM/YYYY. */
  private date(v: CellValue | undefined, field: string): string | undefined {
    if (v === null || v === undefined || String(v).trim() === '') return undefined;
    if (v instanceof Date) {
      return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    }
    if (typeof v === 'number') {
      // Excel serial date stored as a plain number
      const d = new Date(Math.round((v - 25569) * 86400 * 1000));
      return this.date(d, field);
    }
    const s = String(v).trim();
    let y: number, m: number, d: number;
    let match = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (match) {
      [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    } else if ((match = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) {
      [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    } else {
      throw new Error(`${field} must be a date in YYYY-MM-DD format`);
    }
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      throw new Error(`${field} is not a valid date`);
    }
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  /** Accepts Excel times, fractions of a day, HH:mm[:ss] and h:mm AM/PM. */
  private time(v: CellValue | undefined, field: string): string | undefined {
    if (v === null || v === undefined || String(v).trim() === '') return undefined;
    if (v instanceof Date) return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
    if (typeof v === 'number' && v >= 0 && v < 1) {
      const mins = Math.round(v * 24 * 60);
      return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;
    }
    const s = String(v).trim();
    const match = s.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$/i);
    if (!match) throw new Error(`${field} must be a time in HH:mm format`);
    let h = Number(match[1]);
    const min = Number(match[2]);
    const ampm = match[3]?.toLowerCase().replace(/\./g, '');
    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;
    if (h > 23 || min > 59) throw new Error(`${field} is not a valid time`);
    return `${pad(h)}:${pad(min)}`;
  }

  private slugify(text: string) {
    return text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private summarize(
    entity: ImportEntity,
    dryRun: boolean,
    rows: ImportRowResult[],
  ): ImportSummary {
    const count = (s: ImportRowResult['status']) =>
      rows.filter((r) => r.status === s).length;
    return {
      entity,
      dryRun,
      totalRows: rows.length,
      created: count('created'),
      updated: count('updated'),
      valid: count('valid'),
      skipped: count('skipped'),
      failed: count('error'),
      rows,
    };
  }

  // ==================== DESTINATIONS ====================

  async importDestinations(
    rawRows: RawRow[],
    dryRun: boolean,
  ): Promise<ImportSummary> {
    const results: ImportRowResult[] = [];
    const seenSlugs = new Map<string, string>(); // slug -> id (or '' in dry run)

    for (const raw of rawRows) {
      const rowNum = Number(raw.__row);
      const r = this.pick('destinations', raw);
      const label = this.str(r.name);
      try {
        const name = label;
        if (!name) throw new Error('name is required');
        const slug = this.slugify(this.str(r.slug) || name);
        if (!slug) throw new Error('slug could not be generated from name');

        const imagesStr = this.str(r.images);
        const payload: Record<string, any> = {
          name,
          slug,
          type: this.enumVal(r.type, DestinationType, 'type'),
          countryCode: this.str(r.countryCode)?.toUpperCase(),
          description: this.str(r.description),
          latitude: this.num(r.latitude, 'latitude'),
          longitude: this.num(r.longitude, 'longitude'),
          timezone: this.str(r.timezone) || 'UTC',
          localCurrency: (this.str(r.localCurrency) || 'USD').toUpperCase(),
          imageUrl: this.str(r.imageUrl),
          images: imagesStr
            ? imagesStr.split(/[|;\n]/).map((s) => s.trim()).filter(Boolean)
            : undefined,
          popularityScore: this.num(r.popularityScore, 'popularityScore'),
          featured: this.bool(r.featured, 'featured'),
          status: this.enumVal(r.status, EntityStatus, 'status'),
          bestTimeToVisit: this.compact({
            months: this.months(r.bestMonths, 'bestMonths'),
            peakMonths: this.months(r.peakMonths, 'peakMonths'),
            avoidMonths: this.months(r.avoidMonths, 'avoidMonths'),
            avoidReason: this.str(r.avoidReason),
            note: this.str(r.seasonNote),
          }),
        };

        // Resolve parent destination by id or slug (may be created earlier in this file).
        const parentId = this.str(r.parentDestinationId);
        const parentSlug = this.str(r.parentSlug)?.toLowerCase();
        if (parentId) {
          const exists = await this.destinationModel.exists({ _id: parentId });
          if (!exists) throw new Error(`parent destination id "${parentId}" not found`);
          payload.parentDestinationId = parentId;
        } else if (parentSlug) {
          if (seenSlugs.has(parentSlug)) {
            payload.parentDestinationId = seenSlugs.get(parentSlug) || null;
          } else {
            const parent = await this.destinationModel
              .findOne({ slug: parentSlug })
              .select('_id')
              .exec();
            if (!parent) throw new Error(`parent destination "${parentSlug}" not found`);
            payload.parentDestinationId = parent._id;
          }
        }

        Object.keys(payload).forEach(
          (k) => payload[k] === undefined && delete payload[k],
        );

        const dto = plainToInstance(CreateDestinationDto, payload);
        const errors = await validate(dto, {
          whitelist: true,
          forbidNonWhitelisted: true,
        });
        if (errors.length) {
          const msgs = errors.flatMap((e) => Object.values(e.constraints || {}));
          throw new Error(msgs.join('; '));
        }

        if (payload.bestTimeToVisit) payload.bestTimeToVisit = cleanSeason(payload.bestTimeToVisit);
        if (seenSlugs.has(slug)) {
          results.push({ row: rowNum, status: 'skipped', label, message: `duplicate slug "${slug}" earlier in file` });
          continue;
        }
        const existing = await this.destinationModel.findOne({ slug }).select('_id').exec();
        if (existing) {
          seenSlugs.set(slug, existing._id);
          results.push({ row: rowNum, status: 'skipped', label, id: existing._id, message: `slug "${slug}" already exists` });
          continue;
        }

        if (dryRun) {
          seenSlugs.set(slug, '');
          results.push({ row: rowNum, status: 'valid', label });
          continue;
        }

        const created = await this.destinationModel.create(payload);
        seenSlugs.set(slug, created._id);
        results.push({ row: rowNum, status: 'created', label, id: created._id });
      } catch (err: any) {
        results.push({ row: rowNum, status: 'error', label, message: this.errMsg(err) });
      }
    }
    return this.summarize('destinations', dryRun, results);
  }

  // ==================== PLACES ====================

  /**
   * mode 'skip' (default): rows whose slug already exists are skipped.
   * mode 'update': those places are updated with the non-empty cells of the row
   * (empty cells leave the current value alone), e.g. to re-import an export.
   */
  async importPlaces(
    rawRows: RawRow[],
    dryRun: boolean,
    actorId?: string,
    mode: 'skip' | 'update' = 'skip',
  ): Promise<ImportSummary> {
    const results: ImportRowResult[] = [];
    const seenSlugs = new Set<string>();
    const destCache = new Map<string, { id: string; currency: string } | null>();

    const findDest = async (key: string, bySlug: boolean) => {
      const ck = `${bySlug ? 's' : 'i'}:${key}`;
      if (!destCache.has(ck)) {
        const d = await this.destinationModel
          .findOne(bySlug ? { slug: key.toLowerCase() } : { _id: key })
          .select('_id localCurrency')
          .exec();
        destCache.set(ck, d ? { id: d._id, currency: d.localCurrency } : null);
      }
      return destCache.get(ck);
    };

    for (const raw of rawRows) {
      const rowNum = Number(raw.__row);
      const r = this.pick('places', raw);
      let label = this.str(r.name);
      try {
        const slugIn = this.str(r.slug);
        const slug = this.slugify(slugIn || label || '');
        if (!slug) throw new Error(mode === 'update' ? 'slug or name is required' : 'name is required');

        if (seenSlugs.has(slug)) {
          results.push({ row: rowNum, status: 'skipped', label: label || slug, message: `duplicate slug "${slug}" earlier in file` });
          continue;
        }
        seenSlugs.add(slug);
        const existing = await this.placeModel.findOne({ slug }).select('_id name category tags facilities bestTimeToVisit').exec();
        const updating = !!existing && mode === 'update';
        label = label || existing?.name || slug;
        if (existing && !updating) {
          results.push({ row: rowNum, status: 'skipped', label, id: existing._id, message: `slug "${slug}" already exists` });
          continue;
        }
        if (!updating && !this.str(r.name)) throw new Error('name is required');

        const destSlug = this.str(r.destinationSlug);
        const destIdIn = this.str(r.destinationId);
        let dest: { id: string; currency: string } | null | undefined;
        if (destSlug || destIdIn) {
          dest = destIdIn ? await findDest(destIdIn, false) : await findDest(destSlug!, true);
          if (!dest) throw new Error(`destination "${destIdIn || destSlug}" not found`);
        } else if (!updating) {
          throw new Error('destinationSlug or destinationId is required');
        }

        let openingHours: Record<string, any> | undefined;
        const hours = this.str(r.openingHours);
        if (hours) {
          if (hours.startsWith('{')) {
            try {
              openingHours = JSON.parse(hours);
            } catch {
              throw new Error('openingHours is not valid JSON');
            }
          } else {
            openingHours = { note: hours };
          }
        }

        const imageUrls = this.list(r.images);
        const credits = this.listKeepEmpty(r.imageCredits);
        const captions = this.listKeepEmpty(r.imageCaptions);
        let images: string[] | undefined;
        let media: Record<string, any>[] | undefined;
        if (imageUrls && credits) {
          media = imageUrls.map((url, i) => {
            if (!credits[i]) throw new Error(`imageCredits: image ${i + 1} needs a credit (photographer or licence)`);
            return { url, credit: credits[i], ...(captions?.[i] ? { caption: captions[i] } : {}), isCover: i === 0, order: i + 1 };
          });
        } else if (imageUrls) {
          images = imageUrls;
        } else if (credits || captions) {
          throw new Error('imageCredits/imageCaptions need an images column');
        }

        const payload: Record<string, any> = {
          destinationId: dest?.id,
          name: this.str(r.name),
          slug: updating ? (slugIn ? slug : undefined) : slug,
          category: this.code(r.category),
          description: this.str(r.description),
          address: this.str(r.address),
          latitude: this.num(r.latitude, 'latitude'),
          longitude: this.num(r.longitude, 'longitude'),
          images,
          media,
          rating: this.num(r.rating, 'rating'),
          reviewCount: this.num(r.reviewCount, 'reviewCount'),
          shortDescription: this.str(r.shortDescription),
          tags: this.list(r.tags)?.map((t) => this.code(t)!),
          facilities: this.list(r.facilities)?.map((f) => this.code(f)!),
          tips: this.list(r.tips),
          rules: this.list(r.rules),
          entryFee: (() => {
            const free = this.bool(r.isFree, 'isFree');
            return free === undefined ? undefined : { isFree: free };
          })(),
          visitDuration: (() => {
            const min = this.num(r.minVisitMinutes, 'minVisitMinutes');
            const max = this.num(r.maxVisitMinutes, 'maxVisitMinutes');
            if (min === undefined && max === undefined) return undefined;
            return {
              ...(min !== undefined ? { minMinutes: min } : {}),
              ...(max !== undefined ? { maxMinutes: max } : {}),
            };
          })(),
          openingHours,
          website: this.str(r.website),
          contactInfo: (() => {
            const c: Record<string, string> = {};
            const legacy = this.str(r.contactInfo);
            if (legacy) c[/@/.test(legacy) ? 'email' : 'phone'] = legacy;
            const phone = this.str(r.phone);
            const email = this.str(r.email);
            if (phone) c.phone = phone;
            if (email) c.email = email;
            return Object.keys(c).length ? c : undefined;
          })(),
          bookingUrl: this.str(r.bookingUrl),
          status: this.enumVal(r.status, PlaceStatus, 'status'),
          statusNote: this.str(r.statusNote),
          bestTimeToVisit: (() => {
            const b = this.compact({
              timeOfDay: this.list(r.bestTimeOfDay)?.map((t) => this.enumVal(t, TimeOfDay, 'bestTimeOfDay')!),
              months: this.months(r.bestMonths, 'bestMonths'),
              peakMonths: this.months(r.peakMonths, 'peakMonths'),
              avoidMonths: this.months(r.avoidMonths, 'avoidMonths'),
              avoidReason: this.str(r.avoidReason),
              note: this.str(r.bestTimeNote),
              busyHours: this.ranges(r.busyHours, 'busyHours'),
              quietHours: this.ranges(r.quietHours, 'quietHours'),
              busyDays: this.list(r.busyDays)?.map((d) => this.enumVal(d.slice(0, 3), WeekDay, 'busyDays')!),
              crowdNote: this.str(r.crowdNote),
            });
            // Update mode: filled cells replace only their own parts.
            return b && updating && existing?.bestTimeToVisit ? { ...existing.bestTimeToVisit, ...b } : b;
          })(),
        };
        Object.keys(payload).forEach((k) => payload[k] === undefined && delete payload[k]);
        // An existing price list is kept when the row only says free / not free.
        if (updating && payload.entryFee && !payload.entryFee.isFree) delete payload.entryFee;
        const publishStateIn = this.enumVal(r.publishState, PlacePublishState, 'publishState');
        const publishState = publishStateIn || PlacePublishState.PUBLISHED;

        const dto = plainToInstance(updating ? UpdatePlaceDto : CreatePlaceDto, payload);
        const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
        if (errors.length) throw new Error(this.flattenErrors(errors).join('; '));
        const masterErrors = (
          await Promise.all([
            this.masterData.check(MasterDataKind.CATEGORY, payload.category ? [payload.category] : [], existing ? [existing.category] : []),
            this.masterData.check(MasterDataKind.TAG, payload.tags || [], existing?.tags || []),
            this.masterData.check(MasterDataKind.FACILITY, payload.facilities || [], existing?.facilities || []),
          ])
        ).filter(Boolean);
        if (masterErrors.length) throw new Error(masterErrors.join('; '));

        if (dryRun) {
          results.push({ row: rowNum, status: 'valid', label, ...(updating ? { id: existing!._id, message: 'will update the existing place' } : {}) });
          continue;
        }

        if (updating) {
          // Same path as the admin editor: validation, master data rules and audit trail.
          const { changes } = await this.placesService.updateWithChanges(existing!._id, dto as UpdatePlaceDto, actorId);
          results.push({
            row: rowNum,
            status: changes.length ? 'updated' : 'skipped',
            label,
            id: existing!._id,
            ...(changes.length ? { message: `changed: ${changes.map((c) => c.field).join(', ')}` } : { message: 'no changes' }),
          });
          continue;
        }

        // Same path as the admin API, so media, entry fee and hours are normalized identically.
        const created: any = await this.placesService.create(dto as CreatePlaceDto, { actorId, publishState });
        results.push({ row: rowNum, status: 'created', label, id: created.id });
      } catch (err: any) {
        results.push({ row: rowNum, status: 'error', label, message: this.errMsg(err) });
      }
    }
    return this.summarize('places', dryRun, results);
  }

  // ==================== OPENING HOURS & PRICES (C2) ====================

  /** Groups rows by placeSlug and loads each place once. */
  private async groupByPlace(entity: ImportEntity, rawRows: RawRow[]) {
    const groups = new Map<string, { rows: { rowNum: number; r: Record<string, CellValue> }[] }>();
    const orphans: ImportRowResult[] = [];
    for (const raw of rawRows) {
      const r = this.pick(entity, raw);
      const rowNum = Number(raw.__row);
      const slug = this.str(r.placeSlug)?.toLowerCase();
      if (!slug) {
        orphans.push({ row: rowNum, status: 'error', message: 'placeSlug is required' });
        continue;
      }
      if (!groups.has(slug)) groups.set(slug, { rows: [] });
      groups.get(slug)!.rows.push({ rowNum, r });
    }
    const places = await this.placeModel
      .find({ slug: { $in: [...groups.keys()] } })
      .select('_id slug name destinationId openingHours entryFee')
      .lean()
      .exec();
    const bySlug = new Map(places.map((p: any) => [p.slug, p]));
    return { groups, orphans, bySlug };
  }

  /** Writes one place's new value (or reports it), giving every row of the place the same result. */
  private async applyGroup(
    results: ImportRowResult[],
    rows: { rowNum: number }[],
    place: any,
    patch: Record<string, any>,
    dryRun: boolean,
    actorId?: string,
  ) {
    const dto = plainToInstance(UpdatePlaceDto, patch);
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) throw new Error(this.flattenErrors(errors).join('; '));
    if (dryRun) {
      rows.forEach((x) => results.push({ row: x.rowNum, status: 'valid', label: place.name, id: place._id }));
      return;
    }
    const { changes } = await this.placesService.updateWithChanges(place._id, dto, actorId);
    rows.forEach((x, i) =>
      results.push({
        row: x.rowNum,
        status: changes.length ? 'updated' : 'skipped',
        label: place.name,
        id: place._id,
        ...(i === 0 ? { message: changes.length ? 'replaced' : 'no changes' } : {}),
      }),
    );
  }

  /**
   * One row per opening period. The weekly hours and special days of every place
   * in the file are replaced by the rows in the file.
   */
  async importHours(rawRows: RawRow[], dryRun: boolean, actorId?: string): Promise<ImportSummary> {
    const { groups, orphans, bySlug } = await this.groupByPlace('hours', rawRows);
    const results: ImportRowResult[] = [...orphans];
    const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

    for (const [slug, group] of groups) {
      const place = bySlug.get(slug);
      try {
        if (!place) throw new Error(`place "${slug}" not found`);
        const weekly = new Map<string, { day: string; closed?: boolean; periods: any[] }>();
        const special = new Map<string, { date: string; closed?: boolean; periods: any[]; note?: string }>();
        let timezone: string | undefined;
        let hoursNote: string | undefined;
        for (const { rowNum, r } of group.rows) {
          const at = `row ${rowNum}: `;
          try {
            timezone = timezone || this.str(r.timezone);
            hoursNote = hoursNote || this.str(r.hoursNote);
            const dayIn = this.str(r.day)?.toUpperCase().slice(0, 3);
            const date = this.date(r.date, 'date');
            if (!!dayIn === !!date) throw new Error('fill either day or date');
            if (dayIn && !DAYS.includes(dayIn)) throw new Error(`day must be one of ${DAYS.join(', ')}`);
            const closed = this.bool(r.closed, 'closed') || false;
            const open = this.time(r.open, 'open');
            const close = this.time(r.close, 'close');
            if (closed && (open || close)) throw new Error('a closed day has no open/close times');
            if (!closed && (!open || !close)) throw new Error('open and close are required unless closed is TRUE');
            const map: Map<string, any> = dayIn ? weekly : special;
            const key = dayIn || date!;
            const entry = map.get(key) || (dayIn ? { day: dayIn, periods: [] } : { date, periods: [] });
            if (closed) entry.closed = true;
            else entry.periods.push({ open, close });
            if (entry.closed && entry.periods.length) throw new Error(`${key} is both closed and has periods`);
            if (!dayIn && this.str(r.note)) entry.note = this.str(r.note);
            map.set(key, entry);
          } catch (err: any) {
            throw new Error(at + this.errMsg(err));
          }
        }
        const clean = (e: any) => {
          const out: any = { ...e };
          if (out.closed) delete out.periods;
          else delete out.closed;
          return out;
        };
        const current = place.openingHours && typeof place.openingHours === 'object' ? place.openingHours : {};
        const openingHours: Record<string, any> = {
          ...(timezone || current.timezone ? { timezone: timezone || current.timezone } : {}),
          weekly: DAYS.filter((d) => weekly.has(d)).map((d) => clean(weekly.get(d))),
          specialDays: [...special.values()].sort((a, b) => a.date.localeCompare(b.date)).map(clean),
          ...(hoursNote || current.note ? { note: hoursNote || current.note } : {}),
        };
        if (!openingHours.weekly.length) delete openingHours.weekly;
        if (!openingHours.specialDays.length) delete openingHours.specialDays;
        await this.applyGroup(results, group.rows, place, { openingHours }, dryRun, actorId);
      } catch (err: any) {
        group.rows.forEach((x, i) =>
          results.push({ row: x.rowNum, status: 'error', label: place?.name || slug, message: i === 0 ? this.errMsg(err) : 'see the first row of this place' }),
        );
      }
    }
    results.sort((a, b) => a.row - b.row);
    return this.summarize('hours', dryRun, results);
  }

  /** One row per price. The entry fee of every place in the file is replaced. */
  async importPrices(rawRows: RawRow[], dryRun: boolean, actorId?: string): Promise<ImportSummary> {
    const { groups, orphans, bySlug } = await this.groupByPlace('prices', rawRows);
    const results: ImportRowResult[] = [...orphans];
    const destIds = [...new Set([...bySlug.values()].map((p: any) => p.destinationId))];
    const dests = await this.destinationModel.find({ _id: { $in: destIds } }).select('localCurrency').lean().exec();
    const currencyOf = new Map(dests.map((d: any) => [d._id, d.localCurrency || 'USD']));

    for (const [slug, group] of groups) {
      const place = bySlug.get(slug);
      try {
        if (!place) throw new Error(`place "${slug}" not found`);
        const prices: { label: string; amount: number; currency: string }[] = [];
        let freeFlag: boolean | undefined;
        let note: string | undefined;
        for (const { rowNum, r } of group.rows) {
          try {
            const free = this.bool(r.isFree, 'isFree');
            if (free !== undefined) freeFlag = freeFlag === undefined ? free : freeFlag && free;
            note = note || this.str(r.feeNote);
            const labelIn = this.str(r.label);
            const amount = this.num(r.amount, 'amount');
            if (!labelIn && amount === undefined) continue; // flag / note only row
            if (!labelIn) throw new Error('label is required for a price');
            if (amount === undefined || amount < 0) throw new Error('amount must be 0 or more');
            const currency = (this.str(r.currency) || currencyOf.get(place.destinationId) || 'USD').toUpperCase();
            if (!/^[A-Z]{3}$/.test(currency)) throw new Error('currency must be a 3-letter code');
            prices.push({ label: labelIn, amount, currency });
          } catch (err: any) {
            throw new Error(`row ${rowNum}: ${this.errMsg(err)}`);
          }
        }
        const anyPaid = prices.some((p) => p.amount > 0);
        if (freeFlag === true && anyPaid) throw new Error('isFree is TRUE but a price is above 0');
        if (freeFlag === undefined && !prices.length) throw new Error('add a price row or set isFree');
        const entryFee: Record<string, any> = {
          isFree: freeFlag ?? !anyPaid,
          ...(prices.length ? { prices } : {}),
          ...(note ? { note } : {}),
        };
        await this.applyGroup(results, group.rows, place, { entryFee }, dryRun, actorId);
      } catch (err: any) {
        group.rows.forEach((x, i) =>
          results.push({ row: x.rowNum, status: 'error', label: place?.name || slug, message: i === 0 ? this.errMsg(err) : 'see the first row of this place' }),
        );
      }
    }
    results.sort((a, b) => a.row - b.row);
    return this.summarize('prices', dryRun, results);
  }

  // ==================== TRIPS ====================

  async importTrips(rawRows: RawRow[], dryRun: boolean): Promise<ImportSummary> {
    const results: ImportRowResult[] = [];
    const userCache = new Map<string, string | null>();
    const destCache = new Map<string, string | null>();

    const findUser = async (key: string, byEmail: boolean) => {
      const ck = `${byEmail ? 'e' : 'i'}:${key}`;
      if (!userCache.has(ck)) {
        const u = await this.userModel
          .findOne(byEmail ? { email: key.toLowerCase() } : { _id: key })
          .select('_id')
          .exec();
        userCache.set(ck, u ? u._id : null);
      }
      return userCache.get(ck);
    };
    const findDest = async (key: string, bySlug: boolean) => {
      const ck = `${bySlug ? 's' : 'i'}:${key}`;
      if (!destCache.has(ck)) {
        const d = await this.destinationModel
          .findOne(bySlug ? { slug: key.toLowerCase() } : { _id: key })
          .select('_id')
          .exec();
        destCache.set(ck, d ? d._id : null);
      }
      return destCache.get(ck);
    };

    for (const raw of rawRows) {
      const rowNum = Number(raw.__row);
      const r = this.pick('trips', raw);
      const label = this.str(r.name);
      try {
        if (!label) throw new Error('name is required');

        const ownerEmail = this.str(r.ownerEmail);
        const ownerIdIn = this.str(r.ownerId);
        if (!ownerEmail && !ownerIdIn) throw new Error('ownerEmail or ownerId is required');
        const ownerId = ownerIdIn
          ? await findUser(ownerIdIn, false)
          : await findUser(ownerEmail!, true);
        if (!ownerId) throw new Error(`owner "${ownerIdIn || ownerEmail}" not found`);

        const destSlug = this.str(r.destinationSlug);
        const destIdIn = this.str(r.destinationId);
        if (!destSlug && !destIdIn) throw new Error('destinationSlug or destinationId is required');
        const destinationId = destIdIn
          ? await findDest(destIdIn, false)
          : await findDest(destSlug!, true);
        if (!destinationId) throw new Error(`destination "${destIdIn || destSlug}" not found`);

        const startDate = this.date(r.startDate, 'startDate');
        const endDate = this.date(r.endDate, 'endDate');
        if (!startDate) throw new Error('startDate is required');
        if (!endDate) throw new Error('endDate is required');
        if (endDate < startDate) throw new Error('endDate must be on or after startDate');

        const budgetAmount = this.num(r.budgetAmount, 'budgetAmount') ?? 0;
        if (budgetAmount < 0) throw new Error('budgetAmount cannot be negative');
        const budgetCurrency = (this.str(r.budgetCurrency) || 'USD').toUpperCase();
        if (!/^[A-Z]{3}$/.test(budgetCurrency)) throw new Error('budgetCurrency must be a 3-letter code');
        const travelersCount = this.num(r.travelersCount, 'travelersCount') ?? 1;
        if (!Number.isInteger(travelersCount) || travelersCount < 1) {
          throw new Error('travelersCount must be a whole number of at least 1');
        }
        const status = dateStatus(
          this.enumVal(r.status, TripStatus, 'status') || TripStatus.PLANNING,
          startDate,
          endDate,
        );

        if (dryRun) {
          results.push({ row: rowNum, status: 'valid', label });
          continue;
        }

        const trip = await this.tripModel.create({
          ownerId,
          destinationId,
          name: label,
          description: this.str(r.description) || '',
          startDate,
          endDate,
          budgetAmount,
          budgetCurrency,
          travelersCount,
          status,
        });
        await this.tripMemberModel.create({
          tripId: trip._id,
          userId: ownerId,
          role: TripRole.OWNER,
          invitationStatus: InvitationStatus.ACCEPTED,
          canInvite: true,
        });
        results.push({ row: rowNum, status: 'created', label, id: trip._id });
      } catch (err: any) {
        results.push({ row: rowNum, status: 'error', label, message: this.errMsg(err) });
      }
    }
    return this.summarize('trips', dryRun, results);
  }

  // ==================== ITINERARIES ====================

  async importItineraries(
    rawRows: RawRow[],
    dryRun: boolean,
    fixedTripId?: string,
  ): Promise<ImportSummary> {
    const results: ImportRowResult[] = [];
    const tripCache = new Map<string, { id: string; currency: string } | string>();
    // tripId:dayNumber -> dayId ('' for days that would be created in a dry run)
    const dayCache = new Map<string, string>();
    const orderCache = new Map<string, number>(); // dayId -> last displayOrder
    const placeCache = new Map<string, PlaceDocument | null>();

    if (fixedTripId) {
      const exists = await this.tripModel.exists({ _id: fixedTripId, deletedAt: null });
      if (!exists) throw new BadRequestException('Trip not found');
    }

    const resolveTrip = async (id?: string, name?: string) => {
      const ck = id ? `i:${id}` : `n:${name}`;
      if (!tripCache.has(ck)) {
        if (id) {
          const t = await this.tripModel
            .findOne({ _id: id, deletedAt: null })
            .select('_id budgetCurrency')
            .exec();
          tripCache.set(ck, t ? { id: t._id, currency: t.budgetCurrency } : `trip "${id}" not found`);
        } else {
          const ts = await this.tripModel
            .find({ name, deletedAt: null })
            .select('_id budgetCurrency')
            .limit(2)
            .exec();
          tripCache.set(
            ck,
            ts.length === 1
              ? { id: ts[0]._id, currency: ts[0].budgetCurrency }
              : ts.length === 0
                ? `trip named "${name}" not found`
                : `more than one trip is named "${name}"; use tripId instead`,
          );
        }
      }
      const res = tripCache.get(ck)!;
      if (typeof res === 'string') throw new Error(res);
      return res;
    };

    for (const raw of rawRows) {
      const rowNum = Number(raw.__row);
      const r = this.pick('itineraries', raw);
      let itemName = this.str(r.itemName);
      let label = itemName;
      try {
        const tripIdIn = fixedTripId || this.str(r.tripId);
        const tripNameIn = this.str(r.tripName);
        if (!tripIdIn && !tripNameIn) throw new Error('tripId or tripName is required');
        const trip = await resolveTrip(tripIdIn, tripIdIn ? undefined : tripNameIn);

        const placeSlug = this.str(r.placeSlug)?.toLowerCase();
        let place: PlaceDocument | null = null;
        if (placeSlug) {
          if (!placeCache.has(placeSlug)) {
            placeCache.set(placeSlug, await this.placeModel.findOne({ slug: placeSlug }).exec());
          }
          place = placeCache.get(placeSlug)!;
          if (!place) throw new Error(`place "${placeSlug}" not found`);
        }
        const dayNumber = this.num(r.dayNumber, 'dayNumber');
        if (dayNumber === undefined) throw new Error('dayNumber is required');
        if (!Number.isInteger(dayNumber) || dayNumber < 1) {
          throw new Error('dayNumber must be a whole number of at least 1');
        }
        if (!itemName && place) itemName = place.name;
        const dayTitle = this.str(r.dayTitle) || `Day ${dayNumber}`;
        const dayDate = this.date(r.dayDate, 'dayDate');
        label = itemName ? `Day ${dayNumber}: ${itemName}` : `Day ${dayNumber}: ${dayTitle}`;

        const itemType =
          this.enumVal(r.itemType, ItineraryItemType, 'itemType') ||
          ItineraryItemType.ACTIVITY;
        const startTime = this.time(r.startTime, 'startTime');
        const endTime = this.time(r.endTime, 'endTime');
        const durationMinutes = this.num(r.durationMinutes, 'durationMinutes');
        const latitude = this.num(r.latitude, 'latitude') ?? place?.latitude;
        const longitude = this.num(r.longitude, 'longitude') ?? place?.longitude;
        if (latitude !== undefined && (latitude < -90 || latitude > 90)) throw new Error('latitude must be between -90 and 90');
        if (longitude !== undefined && (longitude < -180 || longitude > 180)) throw new Error('longitude must be between -180 and 180');
        const estimatedCost = this.num(r.estimatedCost, 'estimatedCost') ?? 0;
        if (estimatedCost < 0) throw new Error('estimatedCost cannot be negative');
        const currency = (this.str(r.currency) || trip.currency || 'USD').toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) throw new Error('currency must be a 3-letter code');

        // Find or create the day
        const dayKey = `${trip.id}:${dayNumber}`;
        let dayId = dayCache.get(dayKey);
        let dayCreated = false;
        if (dayId === undefined) {
          const existing = await this.dayModel
            .findOne({ tripId: trip.id, dayNumber })
            .select('_id')
            .exec();
          if (existing) {
            dayId = existing._id;
          } else if (dryRun) {
            dayId = '';
            dayCreated = true;
          } else {
            const day = await this.dayModel.create({
              tripId: trip.id,
              dayNumber,
              title: dayTitle,
              date: dayDate || null,
              description: this.str(r.dayDescription) || '',
            });
            dayId = day._id;
            dayCreated = true;
          }
          dayCache.set(dayKey, dayId);
        }

        if (!itemName) {
          results.push({
            row: rowNum,
            status: dayCreated ? (dryRun ? 'valid' : 'created') : 'skipped',
            label,
            id: dayId || undefined,
            message: dayCreated ? 'day only' : 'day already exists, no item on this row',
          });
          continue;
        }

        if (dryRun) {
          results.push({ row: rowNum, status: 'valid', label });
          continue;
        }

        let order = orderCache.get(dayId);
        if (order === undefined) {
          const last = await this.itemModel
            .findOne({ itineraryDayId: dayId })
            .sort({ displayOrder: -1 })
            .select('displayOrder')
            .exec();
          order = last?.displayOrder || 0;
        }
        order += 1;
        orderCache.set(dayId, order);

        const item = await this.itemModel.create({
          tripId: trip.id,
          itineraryDayId: dayId,
          placeId: place?._id ?? null,
          name: itemName,
          type: place && !this.str(r.itemType) ? ItineraryItemType.PLACE : itemType,
          description: this.str(r.description) || '',
          startTime: startTime || null,
          endTime: endTime || null,
          durationMinutes: durationMinutes ?? null,
          locationName: this.str(r.locationName) || place?.address || place?.name || null,
          latitude: latitude ?? null,
          longitude: longitude ?? null,
          notes: this.str(r.notes) || '',
          estimatedCost,
          currency,
          displayOrder: order,
        });
        results.push({ row: rowNum, status: 'created', label, id: item._id });
      } catch (err: any) {
        results.push({ row: rowNum, status: 'error', label, message: this.errMsg(err) });
      }
    }
    return this.summarize('itineraries', dryRun, results);
  }

  /** class-validator errors, including nested ones, as "path: message" strings. */
  private flattenErrors(errors: ValidationError[], prefix = ''): string[] {
    return errors.flatMap((e) => {
      const path = prefix ? `${prefix}.${e.property}` : e.property;
      const own = Object.values(e.constraints || {}).map((m) => (prefix ? `${path}: ${m}` : m));
      return [...own, ...this.flattenErrors(e.children || [], path)];
    });
  }

  /** Like list(), but keeps empty items so they line up with another list (e.g. captions with images). */
  private listKeepEmpty(v: CellValue | undefined): string[] | undefined {
    const s = this.str(v);
    return s ? s.split('|').map((x) => x.trim()) : undefined;
  }

  private list(v: CellValue | undefined): string[] | undefined {
    const s = this.str(v);
    if (!s) return undefined;
    const items = s.split(/[|;\n]/).map((x) => x.trim()).filter(Boolean);
    return items.length ? items : undefined;
  }

  /** "Oct|Nov|12" / "October; November" -> [10, 11, 12]. */
  private months(v: CellValue | undefined, field: string): number[] | undefined {
    const items = this.list(typeof v === 'number' ? String(v) : v);
    if (!items) return undefined;
    const names = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    return items.map((item) => {
      const n = /^\d{1,2}$/.test(item) ? Number(item) : names.indexOf(item.slice(0, 3).toLowerCase()) + 1;
      if (!(n >= 1 && n <= 12)) throw new Error(`${field}: "${item}" is not a month (use Jan-Dec or 1-12)`);
      return n;
    });
  }

  /** "10:00-13:00|16:00-18:00" -> [{ from, to }]. */
  private ranges(v: CellValue | undefined, field: string): { from: string; to: string }[] | undefined {
    const items = this.list(v);
    if (!items) return undefined;
    return items.map((item) => {
      const m = item.match(/^(\d{1,2}):(\d{2})\s*(?:-|–|to)\s*(\d{1,2}):(\d{2})$/i);
      if (!m) throw new Error(`${field}: "${item}" is not a time range like 10:00-13:00`);
      const t = (h: string, mm: string) => `${h.padStart(2, '0')}:${mm}`;
      return { from: t(m[1], m[2]), to: t(m[3], m[4]) };
    });
  }

  /** Drops undefined keys; undefined when nothing is left. */
  private compact<T extends Record<string, any>>(o: T): Partial<T> | undefined {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
    return Object.keys(out).length ? (out as Partial<T>) : undefined;
  }

  /** Master data code: "Water sports" / "water-sports" -> WATER_SPORTS. */
  private code(v: CellValue | undefined): string | undefined {
    const s = this.str(v);
    return s ? s.toUpperCase().replace(/[\s-]+/g, '_') : undefined;
  }

  private errMsg(err: any): string {
    if (err?.code === 11000) return 'duplicate record already exists';
    const details = err?.getResponse?.()?.details;
    if (Array.isArray(details) && details.length) {
      return details.map((d: any) => d.message || String(d)).join('; ');
    }
    if (err?.name === 'ValidationError' && err.errors) {
      return Object.values(err.errors)
        .map((e: any) => e.message)
        .join('; ');
    }
    return err?.message || 'Unknown error';
  }
}
