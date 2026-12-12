import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AccountStatus,
  InvitationStatus,
  NotificationType,
  TripRole,
} from '../../common/enums';
import { AuditLog, AuditLogDocument } from '../../database/schemas/audit-log.schema';
import {
  TripInvitation,
  TripInvitationDocument,
} from '../../database/schemas/trip-invitation.schema';
import {
  TripMember,
  TripMemberDocument,
} from '../../database/schemas/trip-member.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { TripAccessService } from '../trips/trip-access.service';
import {
  InviteMemberDto,
  TransferOwnershipDto,
  UpdateMemberRoleDto,
} from './dto/trip-members.dto';

@Injectable()
export class TripMembersService {
  constructor(
    @InjectModel(Trip.name) private readonly tripModel: Model<TripDocument>,
    @InjectModel(TripMember.name)
    private readonly memberModel: Model<TripMemberDocument>,
    @InjectModel(TripInvitation.name)
    private readonly invitationModel: Model<TripInvitationDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(AuditLog.name)
    private readonly auditLogModel: Model<AuditLogDocument>,
    private readonly tripAccess: TripAccessService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async inviteMember(userId: string, tripId: string, dto: InviteMemberDto) {
    const { trip, member } = await this.tripAccess.assertTripAccess(
      tripId,
      userId,
      [TripRole.OWNER, TripRole.EDITOR],
    );
    if (member.role === TripRole.EDITOR && !member.canInvite) {
      throw new ForbiddenException('Editors are not allowed to invite members on this trip');
    }

    const email = dto.email.trim().toLowerCase();
    const invitedUser = await this.userModel
      .findOne({ email, accountStatus: AccountStatus.ACTIVE })
      .exec();

    if (invitedUser) {
      const existingMember = await this.memberModel
        .findOne({ tripId, userId: invitedUser._id })
        .exec();
      if (existingMember) {
        throw new ConflictException('User is already a member of this trip');
      }
    }

    const existingInvite = await this.invitationModel
      .findOne({
        tripId,
        email,
        status: InvitationStatus.PENDING,
      })
      .exec();
    if (existingInvite) {
      throw new ConflictException('A pending invitation already exists for this email');
    }

    const invitation = await this.invitationModel.create({
      tripId,
      email,
      invitedUserId: invitedUser?._id || null,
      invitedBy: userId,
      role: dto.role,
      status: InvitationStatus.PENDING,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    if (invitedUser) {
      await this.notificationsService.createNotification({
        userId: invitedUser._id,
        type: NotificationType.TRIP_INVITATION,
        title: 'Trip Invitation',
        message: `You have been invited to collaborate on "${trip.name}" as ${dto.role}.`,
        metadata: { tripId, invitationId: invitation._id },
      });
    }

    await this.notificationsService.sendEmail({
      to: email,
      subject: `You are invited to ${trip.name} on RouteDeck`,
      text: `You have been invited to join "${trip.name}" on RouteDeck as ${dto.role}.`,
    });

    return {
      invitationId: invitation._id,
      tripId: invitation.tripId,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
    };
  }

  async listMembers(userId: string, tripId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId);

    const members = await this.memberModel.find({ tripId }).exec();
    const userIds = members.map((m) => m.userId);
    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .exec();
    const userMap = new Map(users.map((u) => [u._id, u]));

    return members.map((m) => {
      const u = userMap.get(m.userId);
      return {
        id: m._id,
        userId: m.userId,
        displayName: u?.displayName || 'Unknown',
        email: u?.email || null,
        profileImageUrl: u?.profileImageUrl || null,
        role: m.role,
        joinedAt: m.joinedAt,
      };
    });
  }

  async listMyInvitations(userId: string, email: string) {
    const invitations = await this.invitationModel
      .find({
        $or: [{ invitedUserId: userId }, { email: email.toLowerCase() }],
        status: InvitationStatus.PENDING,
      })
      .sort({ createdAt: -1 })
      .exec();

    const tripIds = invitations.map((i) => i.tripId);
    const trips = await this.tripModel
      .find({ _id: { $in: tripIds }, deletedAt: null })
      .exec();
    const tripMap = new Map(trips.map((t) => [t._id, t]));

    return invitations
      .filter((i) => tripMap.has(i.tripId))
      .map((i) => ({
        invitationId: i._id,
        tripId: i.tripId,
        tripName: tripMap.get(i.tripId)?.name,
        role: i.role,
        status: i.status,
        expiresAt: i.expiresAt,
      }));
  }

  async acceptInvitation(userId: string, email: string, invitationId: string) {
    const invitation = await this.invitationModel
      .findById(invitationId)
      .exec();
    if (!invitation || invitation.status !== InvitationStatus.PENDING) {
      throw new NotFoundException('Pending invitation not found');
    }

    if (
      invitation.invitedUserId !== userId &&
      invitation.email.toLowerCase() !== email.toLowerCase()
    ) {
      throw new ForbiddenException('This invitation does not belong to you');
    }

    if (invitation.expiresAt.getTime() < Date.now()) {
      invitation.status = InvitationStatus.EXPIRED;
      await invitation.save();
      throw new BadRequestException('Invitation has expired');
    }

    invitation.status = InvitationStatus.ACCEPTED;
    invitation.invitedUserId = userId;
    await invitation.save();

    await this.memberModel.findOneAndUpdate(
      { tripId: invitation.tripId, userId },
      {
        tripId: invitation.tripId,
        userId,
        role: invitation.role,
        invitationStatus: InvitationStatus.ACCEPTED,
        invitedBy: invitation.invitedBy,
        joinedAt: new Date(),
      },
      { upsert: true, new: true },
    );

    await this.notificationsService.createNotification({
      userId: invitation.invitedBy,
      type: NotificationType.INVITATION_ACCEPTED,
      title: 'Invitation Accepted',
      message: `${email} accepted your trip invitation.`,
      metadata: { tripId: invitation.tripId },
    });

    return {
      tripId: invitation.tripId,
      role: invitation.role,
      status: InvitationStatus.ACCEPTED,
    };
  }

  async rejectInvitation(userId: string, email: string, invitationId: string) {
    const invitation = await this.invitationModel
      .findById(invitationId)
      .exec();
    if (!invitation || invitation.status !== InvitationStatus.PENDING) {
      throw new NotFoundException('Pending invitation not found');
    }

    if (
      invitation.invitedUserId !== userId &&
      invitation.email.toLowerCase() !== email.toLowerCase()
    ) {
      throw new ForbiddenException('This invitation does not belong to you');
    }

    invitation.status = InvitationStatus.REJECTED;
    await invitation.save();

    return {
      tripId: invitation.tripId,
      status: InvitationStatus.REJECTED,
    };
  }

  async updateMemberRole(
    actorId: string,
    tripId: string,
    targetUserId: string,
    dto: UpdateMemberRoleDto,
  ) {
    await this.tripAccess.assertTripAccess(tripId, actorId, [TripRole.OWNER]);

    const member = await this.memberModel
      .findOne({ tripId, userId: targetUserId })
      .exec();
    if (!member) {
      throw new NotFoundException('Trip member not found');
    }
    if (member.role === TripRole.OWNER) {
      throw new BadRequestException('Cannot change owner role directly; use transfer-ownership');
    }

    member.role = dto.role;
    await member.save();
    return member.toJSON();
  }

  async removeMember(actorId: string, tripId: string, targetUserId: string) {
    await this.tripAccess.assertTripAccess(tripId, actorId, [TripRole.OWNER]);

    if (actorId === targetUserId) {
      throw new BadRequestException('Owner cannot remove themselves; transfer ownership first');
    }

    const deleted = await this.memberModel
      .findOneAndDelete({ tripId, userId: targetUserId })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Trip member not found');
    }
    return null;
  }

  async transferOwnership(
    actorId: string,
    tripId: string,
    dto: TransferOwnershipDto,
  ) {
    const { trip, member: currentOwner } =
      await this.tripAccess.assertTripAccess(tripId, actorId, [
        TripRole.OWNER,
      ]);

    if (dto.newOwnerUserId === actorId) {
      throw new BadRequestException('You are already the owner');
    }

    const newOwnerMember = await this.memberModel
      .findOne({
        tripId,
        userId: dto.newOwnerUserId,
        invitationStatus: InvitationStatus.ACCEPTED,
      })
      .exec();
    if (!newOwnerMember) {
      throw new BadRequestException('New owner must be an active member of this trip');
    }

    trip.ownerId = dto.newOwnerUserId;
    await trip.save();

    currentOwner.role = TripRole.EDITOR;
    await currentOwner.save();

    newOwnerMember.role = TripRole.OWNER;
    newOwnerMember.canInvite = true;
    await newOwnerMember.save();

    await this.auditLogModel.create({
      actorId,
      action: 'TRIP_OWNERSHIP_TRANSFERRED',
      targetType: 'TRIP',
      targetId: tripId,
      details: {
        previousOwnerId: actorId,
        newOwnerId: dto.newOwnerUserId,
      },
    });

    await this.notificationsService.createNotification({
      userId: dto.newOwnerUserId,
      type: NotificationType.OWNERSHIP_TRANSFERRED,
      title: 'Trip Ownership Transferred',
      message: `You are now the owner of "${trip.name}".`,
      metadata: { tripId },
    });

    return {
      tripId,
      newOwnerUserId: dto.newOwnerUserId,
    };
  }
}
