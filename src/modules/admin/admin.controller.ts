import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { advanceTripStatuses, dateStatus, syncTripStatus } from '../trips/trip-date-status';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectModel } from '@nestjs/mongoose';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsIn,
  Length,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Model } from 'mongoose';
import {
  AuthenticatedUser,
  CurrentUser,
  ResponseMessage,
  Roles,
} from '../../common/decorators';
import {
  buildPaginationMeta,
  PaginationQueryDto,
} from '../../common/dto/pagination.dto';
import {
  AccountStatus,
  AuthProvider,
  ExpenseCategory,
  InvitationStatus,
  PlacePublishState,
  PlaceStatus,
  ItineraryItemType,
  NoteVisibility,
  NotificationType,
  TripRole,
  TripStatus,
  UserRole,
} from '../../common/enums';
import { hashPassword } from '../../common/utils/crypto.util';
import {
  AiGenerationJob,
  AiGenerationJobDocument,
} from '../../database/schemas/ai-generation-job.schema';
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
import {
  Notification,
  NotificationDocument,
} from '../../database/schemas/notification.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import {
  TripExpense,
  TripExpenseDocument,
} from '../../database/schemas/trip-expense.schema';
import {
  TripMember,
  TripMemberDocument,
} from '../../database/schemas/trip-member.schema';
import {
  TripNote,
  TripNoteDocument,
} from '../../database/schemas/trip-note.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import {
  UserPreference,
  UserPreferenceDocument,
} from '../../database/schemas/user-preference.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import {
  PlaceLookupService,
  SUGGESTION_GROUPS,
  SuggestionGroup,
} from '../../integrations/place-lookup/place-lookup.service';
import { QUICK_ADD_MAX, QuickAddPlacesService } from './quick-add-places.service';
import { DestinationsService } from '../destinations/destinations.service';
import { DestinationDiscoveryService } from '../destinations/destination-discovery.service';
import { FreePhotosService } from '../destinations/free-photos.service';
import {
  CreateDestinationDto,
  ListDestinationsQueryDto,
  UpdateDestinationDto,
} from '../destinations/dto/destinations.dto';
import {
  CreatePlaceDto,
  ListPlacesQueryDto,
  UpdatePlaceDto,
} from '../places/dto/places.dto';
import { PlacesService } from '../places/places.service';
import { AuditService } from './audit.service';
import { AdminExportService, EXPORT_ENTITIES, ExportEntity } from './admin-export.service';
import { qualityFilter, QUALITY_SECTIONS, QualitySection } from '../places/place-quality';
import { Transform } from 'class-transformer';
import { memoryStorage } from 'multer';
import {
  AdminImportService,
  IMPORT_ENTITIES,
  ImportEntity,
} from './admin-import.service';

const IMPORT_FILE_INTERCEPTOR = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!/\.(csv|txt|xlsx)$/i.test(file.originalname || '')) {
      return cb(
        new BadRequestException('Only .csv and .xlsx files can be imported'),
        false,
      );
    }
    cb(null, true);
  },
});

const IMPORT_BODY_SCHEMA = {
  schema: {
    type: 'object',
    properties: { file: { type: 'string', format: 'binary' } },
  },
};

export class UpdateUserStatusDto {
  @ApiProperty({ enum: AccountStatus, example: AccountStatus.ACTIVE })
  @IsEnum(AccountStatus)
  accountStatus: AccountStatus;
}

export class UpdateUserRoleDto {
  @ApiProperty({ enum: UserRole, example: UserRole.ADMIN })
  @IsEnum(UserRole)
  role: UserRole;
}

export class AdminCreateUserDto {
  @ApiProperty({ example: 'Jane Doe' })
  @IsString()
  @IsNotEmpty()
  displayName: string;

  @ApiProperty({ example: 'jane@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'StrongPassword@123' })
  @IsString()
  @MinLength(8)
  password: string;

  @ApiPropertyOptional({ enum: UserRole, default: UserRole.USER })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole = UserRole.USER;
}

export class AdminUpdateUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  displayName?: string;

  @ApiPropertyOptional({ enum: UserRole })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({ enum: AccountStatus })
  @IsOptional()
  @IsEnum(AccountStatus)
  accountStatus?: AccountStatus;
}

export class AdminCreateTripDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  ownerId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  destinationId: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty()
  @IsDateString()
  startDate: string;

  @ApiProperty()
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  budgetAmount?: number = 0;

  @ApiPropertyOptional({ default: 'INR' })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  budgetCurrency?: string = 'INR';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  travelersCount?: number = 1;

  @ApiPropertyOptional({ enum: TripStatus, default: TripStatus.PLANNING })
  @IsOptional()
  @IsEnum(TripStatus)
  status?: TripStatus = TripStatus.PLANNING;
}

export class AdminUpdateTripDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  budgetAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(3, 3)
  budgetCurrency?: string;

  @ApiPropertyOptional({ enum: TripStatus })
  @IsOptional()
  @IsEnum(TripStatus)
  status?: TripStatus;
}

export class AdminBulkDeletePlacesDto {
  @ApiPropertyOptional({ type: [String], description: 'Place ids to delete' })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  ids?: string[];

  @ApiPropertyOptional({
    description: 'Set true (without ids) to delete ALL places, optionally limited by destinationId',
  })
  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @ApiPropertyOptional({ description: 'Limit to places of one destination' })
  @IsOptional()
  @IsString()
  destinationId?: string;

  @ApiPropertyOptional({ description: 'Only count what would be deleted / deactivated' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class AdminListPlacesQueryDto extends ListPlacesQueryDto {
  @ApiPropertyOptional({ enum: PlacePublishState, description: 'Admin only: filter by editorial state' })
  @IsOptional()
  @IsEnum(PlacePublishState)
  publishState?: PlacePublishState;

  @ApiPropertyOptional({
    description: `Places missing ALL of these sections (comma list): ${QUALITY_SECTIONS.join(', ')}`,
    example: 'hours,price',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === undefined || value === ''
      ? undefined
      : (Array.isArray(value) ? value : String(value).split(','))
          .map((v: any) => String(v).trim().toLowerCase())
          .filter(Boolean),
  )
  @IsArray()
  @IsIn(QUALITY_SECTIONS as unknown as string[], { each: true })
  missing?: QualitySection[];

  @ApiPropertyOptional({ description: 'true = never verified, or last verified more than 6 months ago' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  unverified?: boolean;
}

export class AdminExportQueryDto extends AdminListPlacesQueryDto {
  @ApiPropertyOptional({ enum: ['xlsx', 'csv'], default: 'xlsx' })
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}

export class AdminIdsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  ids: string[];
}

export class PlaceWorkflowNoteDto {
  @ApiPropertyOptional({ example: 'Please add opening hours before publishing' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class AdminBulkPublishPlacesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  ids: string[];

  @ApiProperty({ enum: ['publish', 'unpublish'] })
  @IsIn(['publish', 'unpublish'])
  action: 'publish' | 'unpublish';
}

export class AuditLogQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'PLACE' })
  @IsOptional()
  @IsString()
  targetType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  targetId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  actorId?: string;

  @ApiPropertyOptional({ example: 'PLACE_UPDATED' })
  @IsOptional()
  @IsString()
  action?: string;

  @ApiPropertyOptional({ description: 'Search actor email, action or target name' })
  @IsOptional()
  @IsString()
  q?: string;
}

export class AdminCreateNotificationDto {
  @ApiPropertyOptional({ description: 'Leave empty to broadcast to all active users' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({ example: 'System Announcement' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ example: 'New destinations have been added!' })
  @IsString()
  @IsNotEmpty()
  message: string;

  @ApiPropertyOptional({ enum: NotificationType, default: NotificationType.TRIP_REMINDER })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType = NotificationType.TRIP_REMINDER;
}

export class PlaceLookupSearchQueryDto {
  @ApiProperty({ example: 'City Palace' })
  @IsString()
  @Length(2, 200)
  q: string;

  @ApiPropertyOptional({ description: 'Search near this destination' })
  @IsOptional()
  @IsString()
  destinationId?: string;
}

export class PlaceSuggestionsQueryDto {
  @ApiPropertyOptional({ enum: Object.keys(SUGGESTION_GROUPS), default: 'sights' })
  @IsOptional()
  @IsIn(Object.keys(SUGGESTION_GROUPS))
  group?: SuggestionGroup = 'sights';
}

export class QuickAddPlacesDto {
  @ApiProperty({ type: [String], description: `placeId values from the suggestions, at most ${QUICK_ADD_MAX}` })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(QUICK_ADD_MAX)
  @IsString({ each: true })
  placeIds: string[];
}

export class PlaceLookupDetailsQueryDto {
  @ApiProperty({ description: 'placeId from the search results' })
  @IsString()
  @Length(1, 300)
  placeId: string;
}

export class FreePhotosDto {
  @ApiPropertyOptional({ description: 'Only this destination and its places; leave out for all' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  destinationId?: string;
}

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(UserPreference.name)
    private readonly prefModel: Model<UserPreferenceDocument>,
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
    @InjectModel(TripNote.name)
    private readonly noteModel: Model<TripNoteDocument>,
    @InjectModel(TripExpense.name)
    private readonly expenseModel: Model<TripExpenseDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @InjectModel(AiGenerationJob.name)
    private readonly aiJobModel: Model<AiGenerationJobDocument>,
    private readonly destinationsService: DestinationsService,
    private readonly placesService: PlacesService,
    private readonly importService: AdminImportService,
    private readonly auditService: AuditService,
    private readonly exportService: AdminExportService,
    private readonly placeLookup: PlaceLookupService,
    private readonly quickAdd: QuickAddPlacesService,
    private readonly discovery: DestinationDiscoveryService,
    private readonly freePhotos: FreePhotosService,
  ) {}

  private async logAdminAction(
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    details?: Record<string, any> | null,
    extra: { targetLabel?: string; changes?: { field: string; from: any; to: any }[] } = {},
  ) {
    await this.auditService.log({
      actorId,
      action,
      targetType,
      targetId,
      details: details || null,
      ...extra,
    });
  }

  /** Editors may not hide places (INACTIVE works like a delete). */
  private assertEditorMayWrite(user: AuthenticatedUser, dto: { status?: PlaceStatus }) {
    if (user.role !== UserRole.ADMIN && dto.status === PlaceStatus.INACTIVE) {
      throw new ForbiddenException('Only admins can set a place to INACTIVE');
    }
  }

  @Get('dashboard')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Admin dashboard retrieved successfully')
  @ApiOperation({ summary: 'Get admin dashboard metrics' })
  async dashboard() {
    const [
      usersCount,
      destinationsCount,
      placesCount,
      tripsCount,
      aiJobsCount,
      notificationsCount,
      placesDraftCount,
      placesInReviewCount,
    ] = await Promise.all([
      // Whole-collection totals come from collection metadata instead of scanning every document.
      this.userModel.estimatedDocumentCount(),
      this.destinationModel.estimatedDocumentCount(),
      this.placeModel.estimatedDocumentCount(),
      this.tripModel.countDocuments({ deletedAt: null }),
      this.aiJobModel.estimatedDocumentCount(),
      this.notificationModel.estimatedDocumentCount(),
      this.placeModel.countDocuments({ publishState: PlacePublishState.DRAFT }),
      this.placeModel.countDocuments({ publishState: PlacePublishState.IN_REVIEW }),
    ]);

    return {
      placesDraftCount,
      placesInReviewCount,
      usersCount,
      destinationsCount,
      placesCount,
      tripsCount,
      aiJobsCount,
      notificationsCount,
    };
  }

  // ==================== USERS CRUD ====================
  @Get('users')
  @ResponseMessage('Users retrieved successfully')
  @ApiOperation({ summary: 'List all users (Admin only)' })
  async listUsers(@Query() query: PaginationQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const [users, total] = await Promise.all([
      this.userModel
        .find({})
        .select('-passwordHash')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.userModel.countDocuments({}),
    ]);

    return {
      data: users.map((u) => u.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  @Post('users')
  @ResponseMessage('User created successfully')
  @ApiOperation({ summary: 'Create a user or admin account (Admin only)' })
  async createUser(
    @CurrentUser('id') adminId: string,
    @Body() dto: AdminCreateUserDto,
  ) {
    const email = dto.email.trim().toLowerCase();
    const exists = await this.userModel.findOne({ email }).exec();
    if (exists) {
      throw new ConflictException('User with this email already exists');
    }

    const user = await this.userModel.create({
      email,
      passwordHash: await hashPassword(dto.password),
      displayName: dto.displayName.trim(),
      authProvider: AuthProvider.LOCAL,
      role: dto.role || UserRole.USER,
      accountStatus: AccountStatus.ACTIVE,
      emailVerifiedAt: new Date(),
    });

    await this.prefModel.create({ userId: user._id });
    await this.logAdminAction(adminId, 'USER_CREATED', 'USER', user._id, {
      role: user.role,
    });

    const out = user.toJSON() as any;
    delete out.passwordHash;
    return out;
  }

  @Get('users/:id')
  @ResponseMessage('User retrieved successfully')
  @ApiOperation({ summary: 'Get user details by ID (Admin only)' })
  async getUser(@Param('id') id: string) {
    const user = await this.userModel
      .findById(id)
      .select('-passwordHash')
      .exec();
    if (!user) throw new NotFoundException('User not found');
    return user.toJSON();
  }

  @Put('users/:id')
  @ResponseMessage('User updated successfully')
  @ApiOperation({ summary: 'Update user details (Admin only)' })
  async updateUser(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() dto: AdminUpdateUserDto,
  ) {
    const user = await this.userModel
      .findByIdAndUpdate(id, dto, { new: true })
      .select('-passwordHash')
      .exec();
    if (!user) throw new NotFoundException('User not found');

    await this.logAdminAction(adminId, 'USER_UPDATED', 'USER', id, dto);
    return user.toJSON();
  }

  @Patch('users/:id/status')
  @ResponseMessage('User status updated successfully')
  @ApiOperation({ summary: 'Update user account status (Admin only)' })
  async updateUserStatus(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { accountStatus: dto.accountStatus },
        { new: true },
      )
      .select('-passwordHash')
      .exec();
    if (!user) throw new NotFoundException('User not found');

    await this.logAdminAction(adminId, 'USER_STATUS_UPDATED', 'USER', id, {
      accountStatus: dto.accountStatus,
    });
    return user.toJSON();
  }

  @Patch('users/:id/role')
  @ResponseMessage('User role updated successfully')
  @ApiOperation({ summary: 'Promote or demote a user role (Admin only)' })
  async updateUserRole(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() dto: UpdateUserRoleDto,
  ) {
    const user = await this.userModel
      .findByIdAndUpdate(id, { role: dto.role }, { new: true })
      .select('-passwordHash')
      .exec();
    if (!user) throw new NotFoundException('User not found');

    await this.logAdminAction(adminId, 'USER_ROLE_UPDATED', 'USER', id, {
      role: dto.role,
    });
    return user.toJSON();
  }

  @Delete('users/:id')
  @ResponseMessage('User deleted successfully')
  @ApiOperation({ summary: 'Soft-delete a user account (Admin only)' })
  async deleteUser(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
  ) {
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { accountStatus: AccountStatus.DELETED, deletedAt: new Date() },
        { new: true },
      )
      .exec();
    if (!user) throw new NotFoundException('User not found');

    await this.logAdminAction(adminId, 'USER_DELETED', 'USER', id);
    return { id, deleted: true };
  }

  // ==================== DESTINATIONS CRUD ====================
  @Get('destinations')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Admin destinations retrieved successfully')
  @ApiOperation({ summary: 'List all destinations including inactive (Admin only)' })
  async listDestinations(@Query() query: ListDestinationsQueryDto) {
    const res: any = await this.destinationsService.list(query, true);
    const trips = await this.destinationsService.tripCounts(res.data.map((d: any) => String(d.id)));
    res.data = res.data.map((d: any) => ({ ...d, tripCount: trips[String(d.id)] || 0 }));
    return res;
  }

  @Post('destinations')
  @ResponseMessage('Destination created successfully')
  @ApiOperation({ summary: 'Create a new destination (Admin only)' })
  async createDestination(
    @CurrentUser('id') adminId: string,
    @Body() dto: CreateDestinationDto,
  ) {
    let created: any = await this.destinationsService.create(dto);
    await this.logAdminAction(
      adminId,
      'DESTINATION_CREATED',
      'DESTINATION',
      created.id,
    );
    if (!created.imageUrl) {
      // A free Wikipedia photo with its credit, until the team adds its own.
      await this.destinationModel.updateOne({ _id: created.id }, { $set: { photoCheckedAt: new Date() } }).exec();
      // At most 4 s here; "Find free photos" on the Destinations page tries again later.
      let timer: NodeJS.Timeout | undefined;
      const found = await Promise.race([
        this.freePhotos.destinationPhoto({ _id: created.id, name: created.name, latitude: created.latitude, longitude: created.longitude, images: created.images }).catch(() => false),
        new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), 4000))),
      ]).finally(() => clearTimeout(timer));
      if (found) {
        const fresh = await this.destinationModel.findById(created.id).exec();
        if (fresh) created = fresh.toJSON();
      } else {
        await this.destinationModel.updateOne({ _id: created.id, $or: [{ imageUrl: null }, { imageUrl: '' }] }, { $set: { photoCheckedAt: null } }).exec();
      }
    }
    return created;
  }

  @Put('destinations/:id')
  @ResponseMessage('Destination updated successfully')
  @ApiOperation({ summary: 'Update a destination (Admin only)' })
  async updateDestination(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() dto: UpdateDestinationDto,
  ) {
    const updated = await this.destinationsService.update(id, dto);
    await this.logAdminAction(
      adminId,
      'DESTINATION_UPDATED',
      'DESTINATION',
      id,
    );
    return updated;
  }

  @Post('destinations/:id/review')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @HttpCode(200)
  @ResponseMessage('Destination marked as reviewed')
  @ApiOperation({ summary: 'Mark a destination that app search added by itself as checked (Admin, Editor)' })
  async reviewDestination(@CurrentUser('id') adminId: string, @Param('id') id: string) {
    const updated: any = await this.discovery.markReviewed(id, adminId);
    await this.logAdminAction(adminId, 'DESTINATION_REVIEWED', 'DESTINATION', id, null, { targetLabel: updated.name });
    return updated;
  }

  @Delete('destinations/:id')
  @ResponseMessage('Destination deleted successfully')
  @ApiOperation({ summary: 'Delete or deactivate a destination (Admin only)' })
  async deleteDestination(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
  ) {
    const res = await this.destinationsService.remove(id);
    await this.logAdminAction(
      adminId,
      'DESTINATION_DELETED',
      'DESTINATION',
      id,
      res,
    );
    return res;
  }

  // ==================== PLACES CRUD ====================
  @Get('places')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Admin places retrieved successfully')
  @ApiOperation({ summary: 'List all places including inactive and unpublished (Admin, Editor)' })
  listPlaces(@Query() query: AdminListPlacesQueryDto) {
    const { rest, extra } = this.splitAdminPlaceQuery(query);
    return this.placesService.list(rest, true, { adminFilter: extra || undefined });
  }

  /** Separates admin-only filters (state, data quality) from the shared place filters. */
  private splitAdminPlaceQuery(query: AdminListPlacesQueryDto) {
    const { publishState, missing, unverified, ...rest } = query as AdminListPlacesQueryDto & { format?: string };
    delete (rest as any).format;
    const and: Record<string, any>[] = [];
    if (publishState === PlacePublishState.PUBLISHED) {
      and.push({ publishState: { $nin: [PlacePublishState.DRAFT, PlacePublishState.IN_REVIEW] } });
    } else if (publishState) {
      and.push({ publishState });
    }
    const quality = qualityFilter(missing || [], !!unverified);
    if (quality) and.push(quality);
    return { rest: rest as ListPlacesQueryDto, extra: and.length ? { $and: and } : null };
  }

  // ==================== FETCH DETAILS (Geoapify + Wikipedia) ====================
  @Get('place-lookup/search')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place lookup results')
  @ApiOperation({
    summary:
      'Fetch details, step 1: find places by name near the destination (Geoapify, 1 credit). Nothing is saved (Admin, Editor)',
  })
  async placeLookupSearch(@Query() query: PlaceLookupSearchQueryDto) {
    const destination = query.destinationId
      ? await this.destinationModel.findById(query.destinationId).select('name latitude longitude').lean().exec()
      : null;
    if (query.destinationId && !destination) throw new NotFoundException('Destination not found');
    return { results: await this.placeLookup.search(query.q, destination) };
  }

  @Get('place-lookup/details')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place details fetched')
  @ApiOperation({
    summary:
      'Fetch details, step 2: suggested place fields from Geoapify (1 credit) and Wikipedia for the editor to check. Nothing is saved (Admin, Editor)',
  })
  placeLookupDetails(@Query() query: PlaceLookupDetailsQueryDto) {
    return this.placeLookup.details(query.placeId);
  }

  // ==================== FREE PHOTOS (Wikipedia / Wikimedia Commons) ====================
  @Get('photos/free')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Destinations and places still to look at for a free photo')
  @ApiOperation({ summary: 'How many destinations and places have no photo and were not looked at yet (Admin, Editor)' })
  async freePhotosRemaining(@Query() query: FreePhotosDto) {
    return { remaining: await this.freePhotos.remaining(query.destinationId) };
  }

  @Post('photos/free')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @HttpCode(200)
  @ResponseMessage('Free photos added')
  @ApiOperation({
    summary:
      'Adds free Wikipedia photos (with credit) to destinations and places without photos, and credits to Commons photos without one. About 7 s per call; call again until done (Admin, Editor)',
  })
  async fillFreePhotos(@CurrentUser('id') adminId: string, @Body() dto: FreePhotosDto) {
    const out = await this.freePhotos.fill(dto.destinationId);
    if (out.destinationsAdded || out.placesAdded || out.creditsAdded) {
      await this.logAdminAction(adminId, 'FREE_PHOTOS_ADDED', dto.destinationId ? 'DESTINATION' : 'PLACE', dto.destinationId || 'all', out);
    }
    return out;
  }

  // ==================== ADD PLACES TO A DESTINATION (pick from suggestions) ====================
  @Get('destinations/:id/place-suggestions')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place suggestions')
  @ApiOperation({
    summary:
      'Places around a destination to pick from (Geoapify, about 4 credits). Each says whether it is already added. Nothing is saved (Admin, Editor)',
  })
  placeSuggestions(@Param('id') id: string, @Query() query: PlaceSuggestionsQueryDto) {
    return this.quickAdd.suggestions(id, query.group || 'sights');
  }

  @Post('destinations/:id/places/quick-add')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @HttpCode(200)
  @ResponseMessage('Places added')
  @ApiOperation({
    summary: `Add picked suggestions as DRAFT places, filled from Geoapify and Wikipedia (no photos). Up to ${QUICK_ADD_MAX} per call; places already in the destination are skipped (Admin, Editor)`,
  })
  async quickAddPlaces(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: QuickAddPlacesDto,
  ) {
    const out = await this.quickAdd.add(id, dto.placeIds, user.id);
    for (const r of out.results) {
      if (r.status === 'added') {
        await this.logAdminAction(user.id, 'PLACE_CREATED', 'PLACE', r.id, { via: 'quick-add', providerPlaceId: r.placeId }, {
          targetLabel: r.name,
        });
      }
    }
    return out;
  }

  @Get('places/quality')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place data quality retrieved')
  @ApiOperation({
    summary:
      'Data quality summary: how many places miss each section, are not verified in 6 months, and the average completeness. Accepts the admin list filters (Admin, Editor)',
  })
  placeQuality(@Query() query: AdminListPlacesQueryDto) {
    const { rest, extra } = this.splitAdminPlaceQuery({ ...query, missing: undefined, unverified: undefined });
    return this.placesService.qualitySummary(this.placesService.adminFilter(rest, extra));
  }

  @Post('places/bulk-verify')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Places marked as verified')
  @ApiOperation({ summary: 'Mark many places as verified today (Admin, Editor)' })
  async bulkVerifyPlaces(@CurrentUser('id') actorId: string, @Body() dto: AdminIdsDto) {
    const res = await this.placesService.bulkVerify(dto.ids, actorId);
    if (res.verified) {
      await this.logAdminAction(actorId, 'PLACES_BULK_VERIFIED', 'PLACE', 'selected', { ...res, ids: dto.ids });
    }
    return res;
  }

  @Post('places/:id/verify')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place marked as verified')
  @ApiOperation({ summary: '"Mark as verified": sets lastVerifiedAt to now (Admin, Editor)' })
  async verifyPlace(@CurrentUser('id') actorId: string, @Param('id') id: string) {
    const before = await this.placeModel.findById(id).select('lastVerifiedAt').lean().exec();
    const place = await this.placesService.verify(id, actorId);
    await this.logAdminAction(actorId, 'PLACE_VERIFIED', 'PLACE', id, null, {
      targetLabel: place.name,
      changes: [{ field: 'lastVerifiedAt', from: (before as any)?.lastVerifiedAt ?? null, to: place.lastVerifiedAt }],
    });
    return place;
  }

  @Get('export/:entity')
  @ApiOperation({
    summary:
      'Export places, opening hours or prices as .xlsx or .csv in the import format. Accepts the admin list filters (Admin only)',
  })
  async exportPlaces(
    @CurrentUser('id') actorId: string,
    @Param('entity') entity: string,
    @Query() query: AdminExportQueryDto,
    @Res() res: any,
  ) {
    if (!EXPORT_ENTITIES.includes(entity as ExportEntity)) {
      throw new NotFoundException(`Unknown export. Use one of: ${EXPORT_ENTITIES.join(', ')}`);
    }
    const { rest, extra } = this.splitAdminPlaceQuery(query);
    const places = await this.placesService.findForExport(this.placesService.adminFilter(rest, extra));
    const file = await this.exportService.build(entity as ExportEntity, places, query.format || 'xlsx');
    await this.logAdminAction(actorId, `${entity.toUpperCase()}_EXPORTED`, 'IMPORT', entity, {
      places: places.length,
      rows: file.rows,
      format: query.format || 'xlsx',
    });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Get('places/:id')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place retrieved successfully')
  @ApiOperation({ summary: 'Get any place with its workflow fields (Admin, Editor)' })
  getPlace(@Param('id') id: string) {
    return this.placesService.getForAdmin(id);
  }

  @Get('places/:id/history')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place history retrieved successfully')
  @ApiOperation({ summary: 'Audit trail of one place: who changed what and when (Admin, Editor)' })
  placeHistory(@Param('id') id: string, @Query() query: PaginationQueryDto) {
    return this.auditService.list({ ...query, targetType: 'PLACE', targetId: id });
  }

  @Post('places/bulk-publish')
  @ResponseMessage('Places publish state updated')
  @ApiOperation({ summary: 'Publish or unpublish many places at once (Admin only)' })
  async bulkPublishPlaces(
    @CurrentUser('id') adminId: string,
    @Body() dto: AdminBulkPublishPlacesDto,
  ) {
    const res = await this.placesService.bulkTransition(dto.ids, dto.action, adminId);
    if (res.changed > 0) {
      await this.logAdminAction(
        adminId,
        dto.action === 'publish' ? 'PLACES_BULK_PUBLISHED' : 'PLACES_BULK_UNPUBLISHED',
        'PLACE',
        'selected',
        { matched: res.matched, changed: res.changed, ids: res.changedIds },
      );
    }
    const { changedIds, ...out } = res;
    return out;
  }

  @Post('places/bulk-delete')
  @ResponseMessage('Places bulk delete processed')
  @ApiOperation({
    summary:
      'Delete selected places (ids) or all places (all=true, optional destinationId). Places used in itineraries are deactivated instead. dryRun=true only counts (Admin only)',
  })
  async bulkDeletePlaces(
    @CurrentUser('id') adminId: string,
    @Body() dto: AdminBulkDeletePlacesDto,
  ) {
    const hasIds = !!dto.ids?.length;
    if (hasIds === !!dto.all) {
      throw new BadRequestException(
        'Send either a non-empty "ids" list or "all": true',
      );
    }
    const res = await this.placesService.removeMany({
      ids: hasIds ? dto.ids : undefined,
      destinationId: dto.destinationId,
      dryRun: dto.dryRun,
    });
    if (!res.dryRun && res.matched > 0) {
      await this.logAdminAction(
        adminId,
        hasIds ? 'PLACES_BULK_DELETED' : 'PLACES_ALL_DELETED',
        'PLACE',
        dto.destinationId ? `destination:${dto.destinationId}` : hasIds ? 'selected' : 'all',
        { ...res, destinationId: dto.destinationId || null },
      );
    }
    return res;
  }

  @Post('places')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place created successfully')
  @ApiOperation({ summary: 'Create a new place. New places start as DRAFT (Admin, Editor)' })
  async createPlace(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePlaceDto,
  ) {
    this.assertEditorMayWrite(user, dto);
    const created: any = await this.placesService.create(dto, { actorId: user.id });
    await this.logAdminAction(user.id, 'PLACE_CREATED', 'PLACE', created.id, null, {
      targetLabel: created.name,
    });
    return created;
  }

  @Put('places/:id')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place updated successfully')
  @ApiOperation({ summary: 'Update a place. Changes to a published place are live at once (Admin, Editor)' })
  async updatePlace(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdatePlaceDto,
  ) {
    this.assertEditorMayWrite(user, dto);
    const { place, changes } = await this.placesService.updateWithChanges(id, dto, user.id);
    if (changes.length) {
      await this.logAdminAction(
        user.id,
        'PLACE_UPDATED',
        'PLACE',
        id,
        { fields: changes.map((c) => c.field) },
        { targetLabel: place.name, changes },
      );
    }
    return place;
  }

  @Post('places/:id/submit')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @ResponseMessage('Place submitted for review')
  @ApiOperation({ summary: 'Submit a draft place for publishing: DRAFT -> IN_REVIEW (Admin, Editor)' })
  submitPlace(@CurrentUser('id') actorId: string, @Param('id') id: string) {
    return this.runPlaceTransition(actorId, id, 'submit');
  }

  @Post('places/:id/publish')
  @ResponseMessage('Place published')
  @ApiOperation({ summary: 'Publish a place so the app can see it (Admin only)' })
  publishPlace(@CurrentUser('id') actorId: string, @Param('id') id: string) {
    return this.runPlaceTransition(actorId, id, 'publish');
  }

  @Post('places/:id/unpublish')
  @ResponseMessage('Place unpublished')
  @ApiOperation({ summary: 'Take a published place out of the app: PUBLISHED -> DRAFT (Admin only)' })
  unpublishPlace(@CurrentUser('id') actorId: string, @Param('id') id: string) {
    return this.runPlaceTransition(actorId, id, 'unpublish');
  }

  @Post('places/:id/reject')
  @ResponseMessage('Place sent back to draft')
  @ApiOperation({ summary: 'Send a place in review back to draft with a note (Admin only)' })
  rejectPlace(
    @CurrentUser('id') actorId: string,
    @Param('id') id: string,
    @Body() dto: PlaceWorkflowNoteDto,
  ) {
    return this.runPlaceTransition(actorId, id, 'reject', dto.note);
  }

  private async runPlaceTransition(
    actorId: string,
    id: string,
    action: 'submit' | 'publish' | 'unpublish' | 'reject',
    note?: string,
  ) {
    const { place, from, to } = await this.placesService.transition(id, action, actorId, note);
    const ACTIONS = {
      submit: 'PLACE_SUBMITTED',
      publish: 'PLACE_PUBLISHED',
      unpublish: 'PLACE_UNPUBLISHED',
      reject: 'PLACE_REJECTED',
    };
    await this.logAdminAction(
      actorId,
      ACTIONS[action],
      'PLACE',
      id,
      note ? { note } : null,
      { targetLabel: place.name, changes: [{ field: 'publishState', from, to }] },
    );
    return place;
  }

  @Delete('places/:id')
  @ResponseMessage('Place deleted successfully')
  @ApiOperation({ summary: 'Delete or deactivate a place (Admin only)' })
  async deletePlace(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
  ) {
    const before = await this.placeModel.findById(id).select('name').lean().exec();
    const res = await this.placesService.remove(id);
    await this.logAdminAction(adminId, 'PLACE_DELETED', 'PLACE', id, res, {
      targetLabel: (before as any)?.name,
    });
    return res;
  }

  // ==================== TRIPS, ITINERARY, NOTES & EXPENSES CRUD ====================
  @Get('trips')
  @ResponseMessage('Admin trips retrieved successfully')
  @ApiOperation({ summary: 'List all trips across the platform (Admin only)' })
  async listTrips(@Query() query: PaginationQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    await advanceTripStatuses(this.tripModel);
    const [trips, total] = await Promise.all([
      this.tripModel
        .find({ deletedAt: null })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.tripModel.countDocuments({ deletedAt: null }),
    ]);

    return {
      data: trips.map((t) => t.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  @Post('trips')
  @ResponseMessage('Trip created by admin')
  @ApiOperation({ summary: 'Create a trip for a user (Admin only)' })
  async createTrip(
    @CurrentUser('id') adminId: string,
    @Body() dto: AdminCreateTripDto,
  ) {
    const trip = await this.tripModel.create({
      ownerId: dto.ownerId,
      destinationId: dto.destinationId,
      name: dto.name.trim(),
      startDate: dto.startDate,
      endDate: dto.endDate,
      budgetAmount: dto.budgetAmount ?? 0,
      budgetCurrency: (dto.budgetCurrency || 'INR').toUpperCase(),
      travelersCount: dto.travelersCount ?? 1,
      status: dateStatus(dto.status || TripStatus.PLANNING, dto.startDate, dto.endDate),
    });

    await this.tripMemberModel.create({
      tripId: trip._id,
      userId: dto.ownerId,
      role: TripRole.OWNER,
      invitationStatus: InvitationStatus.ACCEPTED,
      canInvite: true,
    });

    await this.logAdminAction(adminId, 'TRIP_CREATED', 'TRIP', trip._id);
    return trip.toJSON();
  }

  @Get('trips/:id/details')
  @ResponseMessage('Admin trip details retrieved')
  @ApiOperation({ summary: 'Get trip with itinerary, notes, and expenses (Admin only)' })
  async getTripDetails(@Param('id') tripId: string) {
    const trip = await this.tripModel
      .findOne({ _id: tripId, deletedAt: null })
      .exec();
    if (!trip) throw new NotFoundException('Trip not found');
    await syncTripStatus(trip);

    const [days, items, notes, expenses, members] = await Promise.all([
      this.dayModel.find({ tripId }).sort({ dayNumber: 1 }).exec(),
      this.itemModel.find({ tripId }).sort({ displayOrder: 1 }).exec(),
      this.noteModel.find({ tripId }).sort({ createdAt: -1 }).exec(),
      this.expenseModel.find({ tripId }).sort({ expenseDate: -1 }).exec(),
      this.tripMemberModel.find({ tripId }).exec(),
    ]);

    return {
      trip: trip.toJSON(),
      days: days.map((d) => d.toJSON()),
      items: items.map((i) => i.toJSON()),
      notes: notes.map((n) => n.toJSON()),
      expenses: expenses.map((e) => e.toJSON()),
      members: members.map((m) => m.toJSON()),
    };
  }

  @Put('trips/:id')
  @ResponseMessage('Trip updated by admin')
  @ApiOperation({ summary: 'Update any trip (Admin only)' })
  async updateTrip(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() dto: AdminUpdateTripDto,
  ) {
    const update: Record<string, any> = { ...dto };
    if (update.budgetCurrency) {
      update.budgetCurrency = update.budgetCurrency.toUpperCase();
    }
    const trip = await this.tripModel
      .findOneAndUpdate({ _id: id, deletedAt: null }, update, { new: true })
      .exec();
    if (!trip) throw new NotFoundException('Trip not found');
    await syncTripStatus(trip, {
      datesChanged: (dto.startDate !== undefined || dto.endDate !== undefined) && dto.status === undefined,
    });

    await this.logAdminAction(adminId, 'TRIP_UPDATED', 'TRIP', id, dto);
    return trip.toJSON();
  }

  @Delete('trips/:id')
  @ResponseMessage('Trip deleted by admin')
  @ApiOperation({ summary: 'Soft-delete any trip (Admin only)' })
  async deleteTrip(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
  ) {
    const trip = await this.tripModel
      .findOneAndUpdate(
        { _id: id, deletedAt: null },
        { deletedAt: new Date() },
        { new: true },
      )
      .exec();
    if (!trip) throw new NotFoundException('Trip not found');

    await this.logAdminAction(adminId, 'TRIP_DELETED', 'TRIP', id);
    return { id, deleted: true };
  }

  @Post('trips/:id/itinerary/days')
  @ResponseMessage('Itinerary day added by admin')
  async addTripDay(
    @Param('id') tripId: string,
    @Body() body: { dayNumber: number; title: string; date?: string },
  ) {
    const day = await this.dayModel.create({
      tripId,
      dayNumber: Number(body.dayNumber),
      title: body.title,
      date: body.date || null,
    });
    return day.toJSON();
  }

  @Delete('trips/:id/itinerary/days/:dayId')
  @ResponseMessage('Itinerary day deleted by admin')
  async deleteTripDay(
    @Param('id') tripId: string,
    @Param('dayId') dayId: string,
  ) {
    const day = await this.dayModel.findOneAndDelete({ _id: dayId, tripId });
    await this.itemModel.deleteMany({ itineraryDayId: dayId, tripId });
    if (day) {
      // Keep day numbers continuous (1, 2, 3...) after a delete.
      const later = await this.dayModel
        .find({ tripId, dayNumber: { $gt: day.dayNumber } })
        .sort({ dayNumber: 1 });
      for (const d of later) {
        await this.dayModel.updateOne({ _id: d._id }, { $set: { dayNumber: d.dayNumber - 1 } });
      }
    }
    return { id: dayId, deleted: true };
  }

  @Post('trips/:id/itinerary/items')
  @ResponseMessage('Itinerary item added by admin')
  async addTripItem(
    @Param('id') tripId: string,
    @Body()
    body: {
      dayId: string;
      name: string;
      type?: ItineraryItemType;
      startTime?: string;
      endTime?: string;
    },
  ) {
    const item = await this.itemModel.create({
      tripId,
      itineraryDayId: body.dayId,
      name: body.name,
      type: body.type || ItineraryItemType.ACTIVITY,
      startTime: body.startTime || null,
      endTime: body.endTime || null,
    });
    return item.toJSON();
  }

  @Delete('trips/:id/itinerary/items/:itemId')
  @ResponseMessage('Itinerary item deleted by admin')
  async deleteTripItem(
    @Param('id') tripId: string,
    @Param('itemId') itemId: string,
  ) {
    await this.itemModel.deleteOne({ _id: itemId, tripId });
    return { id: itemId, deleted: true };
  }

  @Post('trips/:id/notes')
  @ResponseMessage('Note added by admin')
  async addTripNote(
    @CurrentUser('id') adminId: string,
    @Param('id') tripId: string,
    @Body() body: { title: string; content: string; visibility?: NoteVisibility },
  ) {
    const note = await this.noteModel.create({
      tripId,
      authorId: adminId,
      title: body.title,
      content: body.content,
      visibility: body.visibility || NoteVisibility.SHARED,
    });
    return note.toJSON();
  }

  @Delete('trips/:id/notes/:noteId')
  @ResponseMessage('Note deleted by admin')
  async deleteTripNote(
    @Param('id') tripId: string,
    @Param('noteId') noteId: string,
  ) {
    await this.noteModel.deleteOne({ _id: noteId, tripId });
    return { id: noteId, deleted: true };
  }

  @Post('trips/:id/expenses')
  @ResponseMessage('Expense added by admin')
  async addTripExpense(
    @CurrentUser('id') adminId: string,
    @Param('id') tripId: string,
    @Body()
    body: {
      title: string;
      category: ExpenseCategory;
      amount: number;
      currency: string;
      expenseDate: string;
    },
  ) {
    const expense = await this.expenseModel.create({
      tripId,
      title: body.title,
      category: body.category || ExpenseCategory.OTHER,
      amount: Number(body.amount),
      currency: (body.currency || 'INR').toUpperCase(),
      expenseDate: body.expenseDate,
      paidBy: adminId,
      createdBy: adminId,
    });
    return expense.toJSON();
  }

  @Delete('trips/:id/expenses/:expenseId')
  @ResponseMessage('Expense deleted by admin')
  async deleteTripExpense(
    @Param('id') tripId: string,
    @Param('expenseId') expenseId: string,
  ) {
    await this.expenseModel.deleteOne({ _id: expenseId, tripId });
    return { id: expenseId, deleted: true };
  }

  // ==================== BULK IMPORT (CSV / EXCEL) ====================
  @Get('import/templates/:entity')
  @ApiOperation({
    summary:
      'Download a CSV or Excel import template for destinations, places, trips or itineraries (Admin only)',
  })
  async downloadImportTemplate(
    @Param('entity') entity: string,
    @Query('format') format: string,
    @Res() res: any,
  ) {
    const ent = this.assertImportEntity(entity);
    const fmt = format === 'csv' ? 'csv' : 'xlsx';
    const file = await this.importService.buildTemplate(ent, fmt);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }

  @Post('import/destinations')
  @ResponseMessage('Destinations import processed')
  @ApiOperation({
    summary:
      'Bulk-create destinations from a CSV or Excel file. Pass dryRun=true to validate only (Admin only)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMPORT_BODY_SCHEMA)
  @UseInterceptors(IMPORT_FILE_INTERCEPTOR)
  async importDestinations(
    @CurrentUser('id') adminId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('dryRun') dryRun?: string,
  ) {
    const rows = await this.importService.parseFile(file);
    const result = await this.importService.importDestinations(
      rows,
      dryRun === 'true',
    );
    await this.logImport(adminId, result, file);
    return result;
  }

  @Post('import/places')
  @ResponseMessage('Places import processed')
  @ApiOperation({
    summary:
      'Bulk-create places & attractions from a CSV or Excel file. Pass dryRun=true to validate only (Admin only)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMPORT_BODY_SCHEMA)
  @UseInterceptors(IMPORT_FILE_INTERCEPTOR)
  async importPlaces(
    @CurrentUser('id') adminId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('dryRun') dryRun?: string,
    @Query('mode') mode?: string,
  ) {
    const rows = await this.importService.parseFile(file);
    const result = await this.importService.importPlaces(
      rows,
      dryRun === 'true',
      adminId,
      mode === 'update' ? 'update' : 'skip',
    );
    await this.logImport(adminId, result, file);
    return result;
  }

  @Post('import/hours')
  @ResponseMessage('Opening hours import processed')
  @ApiOperation({
    summary:
      'Replace opening hours of the places in a CSV or Excel file (one row per period, matched by placeSlug). dryRun=true validates only (Admin only)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMPORT_BODY_SCHEMA)
  @UseInterceptors(IMPORT_FILE_INTERCEPTOR)
  async importHours(
    @CurrentUser('id') adminId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('dryRun') dryRun?: string,
  ) {
    const rows = await this.importService.parseFile(file);
    const result = await this.importService.importHours(rows, dryRun === 'true', adminId);
    await this.logImport(adminId, result, file);
    return result;
  }

  @Post('import/prices')
  @ResponseMessage('Prices import processed')
  @ApiOperation({
    summary:
      'Replace entry fees of the places in a CSV or Excel file (one row per price, matched by placeSlug). dryRun=true validates only (Admin only)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMPORT_BODY_SCHEMA)
  @UseInterceptors(IMPORT_FILE_INTERCEPTOR)
  async importPrices(
    @CurrentUser('id') adminId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('dryRun') dryRun?: string,
  ) {
    const rows = await this.importService.parseFile(file);
    const result = await this.importService.importPrices(rows, dryRun === 'true', adminId);
    await this.logImport(adminId, result, file);
    return result;
  }

  @Post('import/trips')
  @ResponseMessage('Trips import processed')
  @ApiOperation({
    summary:
      'Bulk-create trips from a CSV or Excel file. Pass dryRun=true to validate only (Admin only)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMPORT_BODY_SCHEMA)
  @UseInterceptors(IMPORT_FILE_INTERCEPTOR)
  async importTrips(
    @CurrentUser('id') adminId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('dryRun') dryRun?: string,
  ) {
    const rows = await this.importService.parseFile(file);
    const result = await this.importService.importTrips(rows, dryRun === 'true');
    await this.logImport(adminId, result, file);
    return result;
  }

  @Post('import/itineraries')
  @ResponseMessage('Itinerary import processed')
  @ApiOperation({
    summary:
      'Bulk-create itinerary days and items from a CSV or Excel file. Optional tripId applies every row to one trip; dryRun=true validates only (Admin only)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMPORT_BODY_SCHEMA)
  @UseInterceptors(IMPORT_FILE_INTERCEPTOR)
  async importItineraries(
    @CurrentUser('id') adminId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('dryRun') dryRun?: string,
    @Query('tripId') tripId?: string,
  ) {
    const rows = await this.importService.parseFile(file);
    const result = await this.importService.importItineraries(
      rows,
      dryRun === 'true',
      tripId || undefined,
    );
    await this.logImport(adminId, result, file, tripId);
    return result;
  }

  private assertImportEntity(entity: string): ImportEntity {
    if (!IMPORT_ENTITIES.includes(entity as ImportEntity)) {
      throw new NotFoundException(
        `Unknown import type. Use one of: ${IMPORT_ENTITIES.join(', ')}`,
      );
    }
    return entity as ImportEntity;
  }

  private async logImport(
    adminId: string,
    result: { entity: string; dryRun: boolean; created: number; updated?: number; skipped: number; failed: number; totalRows: number },
    file: Express.Multer.File,
    tripId?: string,
  ) {
    if (result.dryRun || (result.created === 0 && !result.updated)) return;
    await this.logAdminAction(
      adminId,
      `${result.entity.toUpperCase()}_IMPORTED`,
      result.entity === 'itineraries' && tripId ? 'TRIP' : 'IMPORT',
      tripId || result.entity,
      {
        fileName: file?.originalname,
        totalRows: result.totalRows,
        created: result.created,
        updated: result.updated || 0,
        skipped: result.skipped,
        failed: result.failed,
      },
    );
  }

  // ==================== NOTIFICATIONS CRUD ====================
  @Get('notifications')
  @ResponseMessage('Notifications retrieved')
  @ApiOperation({ summary: 'List all platform notifications (Admin only)' })
  async listNotifications(@Query() query: PaginationQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.notificationModel
        .find({})
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.notificationModel.countDocuments({}),
    ]);

    return {
      data: items.map((n) => n.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  @Post('notifications')
  @ResponseMessage('Notification sent successfully')
  @ApiOperation({ summary: 'Send notification to a user or broadcast to all active users' })
  async sendNotification(
    @CurrentUser('id') adminId: string,
    @Body() dto: AdminCreateNotificationDto,
  ) {
    if (dto.userId) {
      const created = await this.notificationModel.create({
        userId: dto.userId,
        type: dto.type || NotificationType.TRIP_REMINDER,
        title: dto.title,
        message: dto.message,
      });
      await this.logAdminAction(
        adminId,
        'NOTIFICATION_SENT',
        'NOTIFICATION',
        created._id,
      );
      return { sentCount: 1, notification: created.toJSON() };
    }

    const activeUsers = await this.userModel
      .find({ accountStatus: AccountStatus.ACTIVE })
      .select('_id')
      .exec();

    const docs = activeUsers.map((u) => ({
      userId: u._id,
      type: dto.type || NotificationType.TRIP_REMINDER,
      title: dto.title,
      message: dto.message,
    }));

    if (docs.length > 0) {
      await this.notificationModel.insertMany(docs);
    }
    await this.logAdminAction(
      adminId,
      'NOTIFICATION_BROADCAST',
      'NOTIFICATION',
      'ALL',
      { sentCount: docs.length },
    );

    return { sentCount: docs.length };
  }

  @Delete('notifications/:id')
  @ResponseMessage('Notification deleted')
  async deleteNotification(@Param('id') id: string) {
    await this.notificationModel.deleteOne({ _id: id });
    return { id, deleted: true };
  }

  // ==================== AI JOBS & AUDIT LOGS ====================
  @Get('ai-jobs')
  @ResponseMessage('AI jobs retrieved')
  @ApiOperation({ summary: 'List all AI itinerary generation jobs (Admin only)' })
  async listAiJobs(@Query() query: PaginationQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const [jobs, total] = await Promise.all([
      this.aiJobModel
        .find({})
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.aiJobModel.countDocuments({}),
    ]);

    return {
      data: jobs.map((j) => j.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  @Delete('ai-jobs/:id')
  @ResponseMessage('AI job deleted')
  async deleteAiJob(@Param('id') id: string) {
    await this.aiJobModel.deleteOne({ _id: id });
    return { id, deleted: true };
  }

  @Get('audit-logs')
  @ResponseMessage('Audit logs retrieved successfully')
  @ApiOperation({
    summary:
      'List audit logs: who changed what and when. Filter by targetType, targetId, actorId, action or q (Admin only)',
  })
  listAuditLogs(@Query() query: AuditLogQueryDto) {
    return this.auditService.list(query);
  }
}
