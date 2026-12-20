import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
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
  Length,
  Min,
  MinLength,
} from 'class-validator';
import { Model } from 'mongoose';
import { CurrentUser, ResponseMessage, Roles } from '../../common/decorators';
import {
  buildPaginationMeta,
  PaginationQueryDto,
} from '../../common/dto/pagination.dto';
import {
  AccountStatus,
  AuthProvider,
  ExpenseCategory,
  InvitationStatus,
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
import { AuditLog, AuditLogDocument } from '../../database/schemas/audit-log.schema';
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
import { DestinationsService } from '../destinations/destinations.service';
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

  @ApiPropertyOptional({ default: 'USD' })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  budgetCurrency?: string = 'USD';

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
    @InjectModel(AuditLog.name)
    private readonly auditLogModel: Model<AuditLogDocument>,
    private readonly destinationsService: DestinationsService,
    private readonly placesService: PlacesService,
    private readonly importService: AdminImportService,
  ) {}

  private async logAdminAction(
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    details?: Record<string, any>,
  ) {
    await this.auditLogModel.create({
      actorId,
      action,
      targetType,
      targetId,
      details: details || null,
    });
  }

  @Get('dashboard')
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
    ] = await Promise.all([
      this.userModel.countDocuments({}),
      this.destinationModel.countDocuments({}),
      this.placeModel.countDocuments({}),
      this.tripModel.countDocuments({ deletedAt: null }),
      this.aiJobModel.countDocuments({}),
      this.notificationModel.countDocuments({}),
    ]);

    return {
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
  @ResponseMessage('Admin destinations retrieved successfully')
  @ApiOperation({ summary: 'List all destinations including inactive (Admin only)' })
  listDestinations(@Query() query: ListDestinationsQueryDto) {
    return this.destinationsService.list(query, true);
  }

  @Post('destinations')
  @ResponseMessage('Destination created successfully')
  @ApiOperation({ summary: 'Create a new destination (Admin only)' })
  async createDestination(
    @CurrentUser('id') adminId: string,
    @Body() dto: CreateDestinationDto,
  ) {
    const created: any = await this.destinationsService.create(dto);
    await this.logAdminAction(
      adminId,
      'DESTINATION_CREATED',
      'DESTINATION',
      created.id,
    );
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
  @ResponseMessage('Admin places retrieved successfully')
  @ApiOperation({ summary: 'List all places including inactive (Admin only)' })
  listPlaces(@Query() query: ListPlacesQueryDto) {
    return this.placesService.list(query, true);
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
  @ResponseMessage('Place created successfully')
  @ApiOperation({ summary: 'Create a new place (Admin only)' })
  async createPlace(
    @CurrentUser('id') adminId: string,
    @Body() dto: CreatePlaceDto,
  ) {
    const created: any = await this.placesService.create(dto);
    await this.logAdminAction(adminId, 'PLACE_CREATED', 'PLACE', created.id);
    return created;
  }

  @Put('places/:id')
  @ResponseMessage('Place updated successfully')
  @ApiOperation({ summary: 'Update a place (Admin only)' })
  async updatePlace(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() dto: UpdatePlaceDto,
  ) {
    const updated = await this.placesService.update(id, dto);
    await this.logAdminAction(adminId, 'PLACE_UPDATED', 'PLACE', id);
    return updated;
  }

  @Delete('places/:id')
  @ResponseMessage('Place deleted successfully')
  @ApiOperation({ summary: 'Delete or deactivate a place (Admin only)' })
  async deletePlace(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
  ) {
    const res = await this.placesService.remove(id);
    await this.logAdminAction(adminId, 'PLACE_DELETED', 'PLACE', id, res);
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
      budgetCurrency: (dto.budgetCurrency || 'USD').toUpperCase(),
      travelersCount: dto.travelersCount ?? 1,
      status: dto.status || TripStatus.PLANNING,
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
      currency: (body.currency || 'USD').toUpperCase(),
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
  ) {
    const rows = await this.importService.parseFile(file);
    const result = await this.importService.importPlaces(rows, dryRun === 'true');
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
    result: { entity: string; dryRun: boolean; created: number; skipped: number; failed: number; totalRows: number },
    file: Express.Multer.File,
    tripId?: string,
  ) {
    if (result.dryRun || result.created === 0) return;
    await this.logAdminAction(
      adminId,
      `${result.entity.toUpperCase()}_IMPORTED`,
      result.entity === 'itineraries' && tripId ? 'TRIP' : 'IMPORT',
      tripId || result.entity,
      {
        fileName: file?.originalname,
        totalRows: result.totalRows,
        created: result.created,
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
  @ApiOperation({ summary: 'List administrative and security audit logs (Admin only)' })
  async listAuditLogs(@Query() query: PaginationQueryDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const [logs, total] = await Promise.all([
      this.auditLogModel
        .find({})
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.auditLogModel.countDocuments({}),
    ]);

    return {
      data: logs.map((l) => l.toJSON()),
      meta: buildPaginationMeta(page, limit, total),
    };
  }
}
