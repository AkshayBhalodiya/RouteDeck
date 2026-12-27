import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { hashPassword, verifyPassword } from '../../common/utils/crypto.util';
import {
  RefreshToken,
  RefreshTokenDocument,
} from '../../database/schemas/refresh-token.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { MediaFile, MediaFileDocument } from '../../database/schemas/media-file.schema';
import { readImageInfo } from '../../common/utils/image-info.util';
import { ChangePasswordDto, UpdateProfileDto } from './dto/users.dto';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshTokenDocument>,
    @InjectModel(MediaFile.name)
    private readonly mediaModel: Model<MediaFileDocument>,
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

  /**
   * Saves a profile photo in MongoDB (served by GET /api/v1/media/:id) and
   * points the user at it. The user's previous uploaded photo is deleted.
   */
  async updateProfileImage(userId: string, data: Buffer, baseUrl: string) {
    // Check the bytes, not the file name or the client's content type.
    const info = readImageInfo(data);
    if (!info) {
      throw new BadRequestException('Only JPEG, PNG, and WEBP images are allowed');
    }
    const existing = await this.userModel.findById(userId).select('profileImageUrl').exec();
    if (!existing) {
      throw new NotFoundException('User not found');
    }
    const media = await this.mediaModel.create({
      contentType: info.type,
      size: data.length,
      width: info.width,
      height: info.height,
      data,
      originalName: null,
      purpose: 'PROFILE',
      uploadedBy: userId,
    });
    const imageUrl = `${baseUrl}/api/v1/media/${media._id}.${info.ext}`;
    const user = await this.userModel
      .findByIdAndUpdate(userId, { profileImageUrl: imageUrl }, { new: true })
      .exec();
    if (!user) {
      await this.mediaModel.deleteOne({ _id: media._id }).exec();
      throw new NotFoundException('User not found');
    }
    const oldId = existing.profileImageUrl?.match(/\/api\/v1\/media\/([\w-]+)\.\w+$/)?.[1];
    if (oldId && oldId !== media._id) {
      await this.mediaModel.deleteOne({ _id: oldId, uploadedBy: userId, purpose: 'PROFILE' }).exec();
    }
    return {
      id: user._id,
      profileImageUrl: user.profileImageUrl,
    };
  }
}
