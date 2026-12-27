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

const roleWords: Record<string, string> = {
  [TripRole.EDITOR]: 'plan it with them (you can edit the plan, budget and notes)',
  [TripRole.VIEWER]: 'see the plan',
};

/** The email sent with an invitation: who invited them and how to join in the app. */
export function invitationEmail(p: {
  to: string;
  inviterName: string;
  tripName: string;
  role: TripRole;
  hasAccount: boolean;
}) {
  const how = p.hasAccount
    ? 'Open the RouteDeck app and go to My Trips. Tap "You\'re invited to a trip" to accept.'
    : `Install the RouteDeck app and sign up with this email address (${p.to}). ` +
      'The invitation will be waiting in My Trips.';
  const text = [
    `${p.inviterName} invited you to the trip "${p.tripName}" on RouteDeck, so you can ${roleWords[p.role] ?? 'see the plan'}.`,
    '',
    how,
    '',
    'The invitation is open for 7 days.',
  ].join('\n');
  return {
    to: p.to,
    subject: `${p.inviterName} invited you to "${p.tripName}" on RouteDeck`,
    text,
  };
}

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

    // An expired invite no longer blocks inviting the same person again.
    await this.expireOld({ tripId, email });
    const existingInvite = await this.invitationModel
      .findOne({
        tripId,
        email,
        status: InvitationStatus.PENDING,
      })
      .exec();
    if (existingInvite) {
      throw new ConflictException('This person is already invited to this trip');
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

    const inviter = await this.userModel.findById(userId).exec();
    const mail = await this.notificationsService.sendEmail(
      invitationEmail({
        to: email,
        inviterName: inviter?.displayName || 'A friend',
        tripName: trip.name,
        role: dto.role,
        hasAccount: Boolean(invitedUser),
      }),
    );

    return {
      invitationId: invitation._id,
      tripId: invitation.tripId,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      // Tells the app whether the person can already see it in RouteDeck and whether an email went out.
      hasAccount: Boolean(invitedUser),
      emailSent: mail.delivered,
    };
  }

  /** Cancels a pending invitation. Same people who may invite may cancel. */
  async cancelInvitation(userId: string, tripId: string, invitationId: string) {
    const { member } = await this.tripAccess.assertTripAccess(tripId, userId, [
      TripRole.OWNER,
      TripRole.EDITOR,
    ]);
    if (member.role === TripRole.EDITOR && !member.canInvite) {
      throw new ForbiddenException('Editors are not allowed to manage invitations on this trip');
    }
    const deleted = await this.invitationModel
      .findOneAndDelete({ _id: invitationId, tripId, status: InvitationStatus.PENDING })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Pending invitation not found');
    }
    return null;
  }

  /**
   * Links pending invitations sent to this email before the person had an account, and
   * puts each one in their notifications. Called after sign-up.
   */
  async claimInvitationsForNewUser(userId: string, email: string) {
    const normalized = email.trim().toLowerCase();
    await this.expireOld({ email: normalized });
    const invitations = await this.invitationModel
      .find({ email: normalized, status: InvitationStatus.PENDING })
      .exec();
    for (const invitation of invitations) {
      invitation.invitedUserId = userId;
      await invitation.save();
      const trip = await this.tripModel
        .findOne({ _id: invitation.tripId, deletedAt: null })
        .exec();
      if (!trip) continue;
      await this.notificationsService.createNotification({
        userId,
        type: NotificationType.TRIP_INVITATION,
        title: 'Trip Invitation',
        message: `You have been invited to collaborate on "${trip.name}" as ${invitation.role}.`,
        metadata: { tripId: trip._id, invitationId: invitation._id },
      });
    }
    return invitations.length;
  }

  /** Marks pending invitations past their expiry date as EXPIRED. */
  private async expireOld(filter: Record<string, unknown>) {
    await this.invitationModel
      .updateMany(
        { ...filter, status: InvitationStatus.PENDING, expiresAt: { $lt: new Date() } },
        { $set: { status: InvitationStatus.EXPIRED } },
      )
      .exec();
  }

  /**
   * Members of the trip, then invitations that are still waiting for an answer
   * (status PENDING, userId null, invitationId set), so the inviter can see and cancel them.
   */
  async listMembers(userId: string, tripId: string) {
    await this.tripAccess.assertTripAccess(tripId, userId);

    const members = await this.memberModel.find({ tripId }).exec();
    await this.expireOld({ tripId });
    const invitations = await this.invitationModel
      .find({ tripId, status: InvitationStatus.PENDING })
      .sort({ createdAt: 1 })
      .exec();
    const userIds = [
      ...members.map((m) => m.userId),
      ...invitations.map((i) => i.invitedUserId).filter((id): id is string => Boolean(id)),
    ];
    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .exec();
    const userMap = new Map(users.map((u) => [u._id, u]));

    const active = members.map((m) => {
      const u = userMap.get(m.userId);
      return {
        id: m._id,
        userId: m.userId,
        invitationId: null,
        displayName: u?.displayName || 'Unknown',
        email: u?.email || null,
        profileImageUrl: u?.profileImageUrl || null,
        role: m.role,
        status: InvitationStatus.ACCEPTED,
        joinedAt: m.joinedAt,
      };
    });
    const pending = invitations.map((i) => {
      const u = i.invitedUserId ? userMap.get(i.invitedUserId) : undefined;
      return {
        id: i._id,
        userId: null,
        invitationId: i._id,
        displayName: u?.displayName || i.email,
        email: i.email,
        profileImageUrl: u?.profileImageUrl || null,
        role: i.role,
        status: InvitationStatus.PENDING,
        hasAccount: Boolean(u),
        expiresAt: i.expiresAt,
        joinedAt: null,
      };
    });
    return [...active, ...pending];
  }

  async listMyInvitations(userId: string, email: string) {
    await this.expireOld({ $or: [{ invitedUserId: userId }, { email: email.toLowerCase() }] });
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
