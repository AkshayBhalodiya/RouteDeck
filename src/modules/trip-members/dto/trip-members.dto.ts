import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsNotEmpty, IsString } from 'class-validator';
import { TripRole } from '../../../common/enums';

export class InviteMemberDto {
  @ApiProperty({ example: 'friend@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ enum: [TripRole.EDITOR, TripRole.VIEWER], example: TripRole.EDITOR })
  @IsEnum([TripRole.EDITOR, TripRole.VIEWER])
  role: TripRole;
}

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: [TripRole.EDITOR, TripRole.VIEWER], example: TripRole.EDITOR })
  @IsEnum([TripRole.EDITOR, TripRole.VIEWER])
  role: TripRole;
}

export class TransferOwnershipDto {
  @ApiProperty({ example: 'uuid' })
  @IsString()
  @IsNotEmpty()
  newOwnerUserId: string;
}
