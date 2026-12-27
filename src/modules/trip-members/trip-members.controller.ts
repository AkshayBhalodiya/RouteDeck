import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ResponseMessage } from '../../common/decorators';
import type { AuthenticatedUser } from '../../common/decorators';
import {
  InviteMemberDto,
  TransferOwnershipDto,
  UpdateMemberRoleDto,
} from './dto/trip-members.dto';
import { TripMembersService } from './trip-members.service';

@ApiTags('Trip Members & Sharing')
@ApiBearerAuth('access-token')
@Controller('trips')
export class TripMembersController {
  constructor(private readonly tripMembersService: TripMembersService) {}

  @Get('invitations')
  @ResponseMessage('Invitations retrieved successfully')
  @ApiOperation({ summary: 'List pending trip invitations for current user' })
  listMyInvitations(@CurrentUser() user: AuthenticatedUser) {
    return this.tripMembersService.listMyInvitations(user.id, user.email);
  }

  @Post('invitations/:id/accept')
  @ResponseMessage('Trip invitation accepted')
  @ApiOperation({ summary: 'Accept a trip invitation' })
  acceptInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') invitationId: string,
  ) {
    return this.tripMembersService.acceptInvitation(
      user.id,
      user.email,
      invitationId,
    );
  }

  @Post('invitations/:id/reject')
  @ResponseMessage('Trip invitation rejected')
  @ApiOperation({ summary: 'Reject a trip invitation' })
  rejectInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') invitationId: string,
  ) {
    return this.tripMembersService.rejectInvitation(
      user.id,
      user.email,
      invitationId,
    );
  }

  @Post(':id/invitations')
  @ResponseMessage('Invitation sent successfully')
  @ApiOperation({ summary: 'Invite a user to collaborate on a trip' })
  inviteMember(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Body() dto: InviteMemberDto,
  ) {
    return this.tripMembersService.inviteMember(userId, tripId, dto);
  }

  @Delete(':id/invitations/:invitationId')
  @ResponseMessage('Invitation cancelled')
  @ApiOperation({ summary: 'Cancel a pending invitation (Owner, or Editor who may invite)' })
  cancelInvitation(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
    @Param('invitationId') invitationId: string,
  ) {
    return this.tripMembersService.cancelInvitation(userId, tripId, invitationId);
  }

  @Get(':id/members')
  @ResponseMessage('Trip members retrieved successfully')
  @ApiOperation({ summary: 'List trip members' })
  listMembers(
    @CurrentUser('id') userId: string,
    @Param('id') tripId: string,
  ) {
    return this.tripMembersService.listMembers(userId, tripId);
  }

  @Patch(':id/members/:userId/role')
  @ResponseMessage('Member role updated successfully')
  @ApiOperation({ summary: 'Update a trip member role (Owner only)' })
  updateRole(
    @CurrentUser('id') actorId: string,
    @Param('id') tripId: string,
    @Param('userId') targetUserId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.tripMembersService.updateMemberRole(
      actorId,
      tripId,
      targetUserId,
      dto,
    );
  }

  @Delete(':id/members/:userId')
  @ResponseMessage('Member removed successfully')
  @ApiOperation({ summary: 'Remove a member from a trip (Owner only)' })
  removeMember(
    @CurrentUser('id') actorId: string,
    @Param('id') tripId: string,
    @Param('userId') targetUserId: string,
  ) {
    return this.tripMembersService.removeMember(actorId, tripId, targetUserId);
  }

  @Post(':id/transfer-ownership')
  @ResponseMessage('Trip ownership transferred successfully')
  @ApiOperation({ summary: 'Transfer trip ownership to another active member' })
  transferOwnership(
    @CurrentUser('id') actorId: string,
    @Param('id') tripId: string,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.tripMembersService.transferOwnership(actorId, tripId, dto);
  }
}
