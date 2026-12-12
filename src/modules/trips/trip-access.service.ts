import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { InvitationStatus, TripRole } from '../../common/enums';
import {
  TripMember,
  TripMemberDocument,
} from '../../database/schemas/trip-member.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';

@Injectable()
export class TripAccessService {
  constructor(
    @InjectModel(Trip.name) private readonly tripModel: Model<TripDocument>,
    @InjectModel(TripMember.name)
    private readonly tripMemberModel: Model<TripMemberDocument>,
  ) {}

  async assertTripAccess(
    tripId: string,
    userId: string,
    allowedRoles: TripRole[] = [TripRole.OWNER, TripRole.EDITOR, TripRole.VIEWER],
  ): Promise<{ trip: TripDocument; member: TripMemberDocument }> {
    const trip = await this.tripModel
      .findOne({ _id: tripId, deletedAt: null })
      .exec();
    if (!trip) {
      throw new NotFoundException('Trip not found');
    }

    const member = await this.tripMemberModel
      .findOne({
        tripId,
        userId,
        invitationStatus: InvitationStatus.ACCEPTED,
      })
      .exec();

    if (!member) {
      throw new ForbiddenException('You do not have access to this trip');
    }

    if (!allowedRoles.includes(member.role)) {
      throw new ForbiddenException(
        'Your trip role does not permit this action',
      );
    }

    return { trip, member };
  }
}
