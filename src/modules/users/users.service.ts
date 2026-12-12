import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { hashPassword, verifyPassword } from '../../common/utils/crypto.util';
import {
  RefreshToken,
  RefreshTokenDocument,
} from '../../database/schemas/refresh-token.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { ChangePasswordDto, UpdateProfileDto } from './dto/users.dto';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshTokenDocument>,
    private readonly configService: ConfigService,
  ) {}

  async getProfile(userId: string) {
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return {
      id: user._id,
      displayName: user.displayName,
      email: user.email,
      profileImageUrl: user.profileImageUrl,
      authProvider: user.authProvider,
      createdAt: user.createdAt,
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const update: Record<string, any> = {};
    if (dto.displayName !== undefined) {
      update.displayName = dto.displayName.trim();
    }
    if (dto.profileImageUrl !== undefined) {
      update.profileImageUrl = dto.profileImageUrl;
    }

    const user = await this.userModel
      .findByIdAndUpdate(userId, update, { new: true })
      .exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return {
      id: user._id,
      displayName: user.displayName,
      email: user.email,
      profileImageUrl: user.profileImageUrl,
      authProvider: user.authProvider,
      createdAt: user.createdAt,
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.userModel.findById(userId).exec();
    if (!user || !user.passwordHash) {
      throw new BadRequestException('Password change is not available for this account');
    }

    const valid = await verifyPassword(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    user.passwordHash = await hashPassword(dto.newPassword);
    await user.save();

    await this.refreshTokenModel.updateMany(
      { userId, revokedAt: null },
      { revokedAt: new Date() },
    );

    return null;
  }

  async updateProfileImage(userId: string, filename: string) {
    const appUrl =
      this.configService.get<string>('appUrl') || 'http://localhost:3000';
    const imageUrl = `${appUrl}/uploads/profiles/${filename}`;
    const user = await this.userModel
      .findByIdAndUpdate(userId, { profileImageUrl: imageUrl }, { new: true })
      .exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return {
      id: user._id,
      profileImageUrl: user.profileImageUrl,
    };
  }
}
