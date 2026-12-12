import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { Model } from 'mongoose';
import { CurrentUser, ResponseMessage, Roles } from '../../common/decorators';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { AccountStatus, UserRole } from '../../common/enums';
import { AuditLog, AuditLogDocument } from '../../database/schemas/audit-log.schema';
import {
  Destination,
  DestinationDocument,
} from '../../database/schemas/destination.schema';
import { Place, PlaceDocument } from '../../database/schemas/place.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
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

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Destination.name)
    private readonly destinationModel: Model<DestinationDocument>,
    @InjectModel(Place.name) private readonly placeModel: Model<PlaceDocument>,
    @InjectModel(Trip.name) private readonly tripModel: Model<TripDocument>,
    @InjectModel(AuditLog.name)
    private readonly auditLogModel: Model<AuditLogDocument>,
    private readonly destinationsService: DestinationsService,
    private readonly placesService: PlacesService,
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
    const [usersCount, destinationsCount, placesCount, tripsCount] =
      await Promise.all([
        this.userModel.countDocuments({}),
        this.destinationModel.countDocuments({}),
        this.placeModel.countDocuments({}),
        this.tripModel.countDocuments({ deletedAt: null }),
      ]);

    return {
      usersCount,
      destinationsCount,
      placesCount,
      tripsCount,
    };
  }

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

  @Get('places')
  @ResponseMessage('Admin places retrieved successfully')
  @ApiOperation({ summary: 'List all places including inactive (Admin only)' })
  listPlaces(@Query() query: ListPlacesQueryDto) {
    return this.placesService.list(query, true);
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
}
