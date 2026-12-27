import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model } from 'mongoose';
import {
  AccountStatus,
  AuthProvider,
  NotificationType,
  TripRole,
  UserRole,
} from '../../common/enums';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../../common/utils/crypto.util';
import {
  PasswordResetToken,
  PasswordResetTokenDocument,
} from '../../database/schemas/password-reset-token.schema';
import {
  RefreshToken,
  RefreshTokenDocument,
} from '../../database/schemas/refresh-token.schema';
import { TripMember, TripMemberDocument } from '../../database/schemas/trip-member.schema';
import { Trip, TripDocument } from '../../database/schemas/trip.schema';
import {
  UserPreference,
  UserPreferenceDocument,
} from '../../database/schemas/user-preference.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { TripMembersService } from '../trip-members/trip-members.service';
import {
  DeactivateAccountDto,
  DeleteAccountDto,
  ForgotPasswordDto,
  LoginDto,
  ReactivateAccountDto,
  RefreshTokenDto,
  RegisterDto,
  ResetPasswordDto,
} from './dto/auth.dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(UserPreference.name)
    private readonly prefModel: Model<UserPreferenceDocument>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshTokenDocument>,
    @InjectModel(PasswordResetToken.name)
    private readonly resetTokenModel: Model<PasswordResetTokenDocument>,
    @InjectModel(Trip.name) private readonly tripModel: Model<TripDocument>,
    @InjectModel(TripMember.name)
    private readonly tripMemberModel: Model<TripMemberDocument>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
    private readonly tripMembersService: TripMembersService,
  ) {}

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private async issueTokens(
    user: UserDocument,
    deviceName?: string,
    userAgent?: string,
  ) {
    const expiresInSeconds =
      this.configService.get<number>('jwt.accessExpiresInSeconds') || 900;
    const accessSecret = this.configService.get<string>('jwt.accessSecret')!;
    const accessExpiresIn =
      this.configService.get<string>('jwt.accessExpiresIn') || '15m';

    const accessToken = await this.jwtService.signAsync(
      {
        sub: user._id,
        email: user.email,
        role: user.role,
      },
      {
        secret: accessSecret,
        expiresIn: accessExpiresIn as any,
      },
    );

    const rawRefreshToken = generateOpaqueToken(48);
    const tokenHash = hashToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await this.refreshTokenModel.create({
      userId: user._id,
      tokenHash,
      expiresAt,
      deviceName: deviceName || null,
      userAgent: userAgent || null,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      tokenType: 'Bearer',
      expiresIn: expiresInSeconds,
    };
  }

  async register(dto: RegisterDto, userAgent?: string) {
    const email = this.normalizeEmail(dto.email);
    const existing = await this.userModel.findOne({ email }).exec();
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await hashPassword(dto.password);
    const user = await this.userModel.create({
      email,
      passwordHash,
      displayName: dto.displayName.trim(),
      authProvider: AuthProvider.LOCAL,
      role: UserRole.USER,
      accountStatus: AccountStatus.ACTIVE,
      lastLoginAt: new Date(),
    });

    await this.prefModel.create({
      userId: user._id,
      preferredCurrency: 'INR',
      preferredLanguage: 'en',
    });

    const tokens = await this.issueTokens(user, undefined, userAgent);

    await this.notificationsService.createNotification({
      userId: user._id,
      type: NotificationType.WELCOME,
      title: 'Welcome to RouteDeck',
      message: 'Start planning smarter and traveling better with RouteDeck.',
    });

    await this.notificationsService.sendEmail({
      to: user.email,
      subject: 'Welcome to RouteDeck!',
      text: `Hi ${user.displayName}, welcome to RouteDeck!`,
    });

    // Trips this email was invited to before the account existed.
    // Best effort: sign-up must not fail because of this.
    await this.tripMembersService
      .claimInvitationsForNewUser(user._id, user.email)
      .catch((err: Error) => this.logger.warn(`Could not link invitations: ${err.message}`));

    return {
      user: {
        id: user._id,
        displayName: user.displayName,
        email: user.email,
        emailVerified: Boolean(user.emailVerifiedAt),
      },
      ...tokens,
    };
  }

  async login(dto: LoginDto, userAgent?: string) {
    const email = this.normalizeEmail(dto.email);
    const user = await this.userModel.findOne({ email }).exec();
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const valid = await verifyPassword(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.accountStatus === AccountStatus.DISABLED) {
      throw new ForbiddenException(
        'Account is deactivated. Please reactivate your account to continue.',
      );
    }
    if (user.accountStatus === AccountStatus.DELETED) {
      throw new ForbiddenException(
        'Account is scheduled for deletion. Reactivate within the recovery window.',
      );
    }

    const requireVerification = this.configService.get<boolean>(
      'auth.requireEmailVerification',
    );
    if (requireVerification && !user.emailVerifiedAt) {
      throw new ForbiddenException('Email verification is required before login');
    }

    user.lastLoginAt = new Date();
    await user.save();

    const tokens = await this.issueTokens(user, dto.deviceName, userAgent);
    return {
      user: {
        id: user._id,
        displayName: user.displayName,
        email: user.email,
        emailVerified: Boolean(user.emailVerifiedAt),
      },
      ...tokens,
    };
  }

  async refresh(dto: RefreshTokenDto, userAgent?: string) {
    const tokenHash = hashToken(dto.refreshToken);
    const existing = await this.refreshTokenModel
      .findOne({ tokenHash })
      .exec();

    if (!existing) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // Reuse detection: if a revoked token is presented again, revoke ALL user sessions
    if (existing.revokedAt) {
      this.logger.warn(
        `Refresh token reuse detected for user ${existing.userId}. Revoking all sessions.`,
      );
      await this.refreshTokenModel.updateMany(
        { userId: existing.userId, revokedAt: null },
        { revokedAt: new Date() },
      );
      throw new UnauthorizedException(
        'Refresh token reuse detected. All sessions have been revoked.',
      );
    }

    if (existing.expiresAt.getTime() < Date.now()) {
      existing.revokedAt = new Date();
      await existing.save();
      throw new UnauthorizedException('Refresh token has expired');
    }

    const user = await this.userModel.findById(existing.userId).exec();
    if (!user || user.accountStatus !== AccountStatus.ACTIVE) {
      throw new UnauthorizedException('Account is not active');
    }

    existing.revokedAt = new Date();
    existing.lastUsedAt = new Date();
    await existing.save();

    return this.issueTokens(
      user,
      existing.deviceName || undefined,
      userAgent || existing.userAgent || undefined,
    );
  }

  async logout(userId: string, dto: RefreshTokenDto) {
    const tokenHash = hashToken(dto.refreshToken);
    await this.refreshTokenModel.findOneAndUpdate(
      { userId, tokenHash, revokedAt: null },
      { revokedAt: new Date() },
    );
    return null;
  }

  async logoutAll(userId: string) {
    await this.refreshTokenModel.updateMany(
      { userId, revokedAt: null },
      { revokedAt: new Date() },
    );
    return null;
  }

  async getMe(userId: string) {
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return {
      id: user._id,
      displayName: user.displayName,
      email: user.email,
      profileImageUrl: user.profileImageUrl,
      role: user.role,
      accountStatus: user.accountStatus,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = this.normalizeEmail(dto.email);
    const user = await this.userModel.findOne({ email }).exec();

    if (user && user.accountStatus === AccountStatus.ACTIVE) {
      const rawToken = generateOpaqueToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

      await this.resetTokenModel.create({
        userId: user._id,
        tokenHash,
        expiresAt,
      });

      await this.notificationsService.sendEmail({
        to: user.email,
        subject: 'RouteDeck Password Reset',
        text: `Use this token to reset your password (valid for 15 minutes): ${rawToken}`,
      });

      // In test/development mode, log only a safe notice (never leak secrets in API response)
      if (this.configService.get<string>('nodeEnv') === 'test') {
        this.logger.debug(`Password reset token generated for ${user.email}`);
      }
    }

    return null;
  }

  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = hashToken(dto.token);
    const resetRecord = await this.resetTokenModel
      .findOne({ tokenHash })
      .exec();

    if (
      !resetRecord ||
      resetRecord.usedAt ||
      resetRecord.expiresAt.getTime() < Date.now()
    ) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const user = await this.userModel.findById(resetRecord.userId).exec();
    if (!user || user.accountStatus !== AccountStatus.ACTIVE) {
      throw new BadRequestException('Account cannot be updated');
    }

    user.passwordHash = await hashPassword(dto.newPassword);
    await user.save();

    resetRecord.usedAt = new Date();
    await resetRecord.save();

    await this.refreshTokenModel.updateMany(
      { userId: user._id, revokedAt: null },
      { revokedAt: new Date() },
    );

    return null;
  }

  async deactivateAccount(userId: string, dto: DeactivateAccountDto) {
    if (!dto.confirmation) {
      throw new BadRequestException('Confirmation is required');
    }
    const user = await this.userModel.findById(userId).exec();
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('User not found');
    }

    const valid = await verifyPassword(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid current password');
    }

    user.accountStatus = AccountStatus.DISABLED;
    await user.save();

    await this.refreshTokenModel.updateMany(
      { userId, revokedAt: null },
      { revokedAt: new Date() },
    );
    return null;
  }

  async deleteAccount(userId: string, dto: DeleteAccountDto) {
    if (!dto.confirmation) {
      throw new BadRequestException('Confirmation is required');
    }
    const user = await this.userModel.findById(userId).exec();
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('User not found');
    }

    const valid = await verifyPassword(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid current password');
    }

    const now = new Date();
    const retentionDays =
      this.configService.get<number>('retention.retentionDays') || 30;
    const recoveryAvailableUntil = new Date(
      now.getTime() + retentionDays * 24 * 60 * 60 * 1000,
    );

    user.accountStatus = AccountStatus.DELETED;
    user.deletedAt = now;
    user.deletionReason = dto.reason || null;
    await user.save();

    await this.refreshTokenModel.updateMany(
      { userId, revokedAt: null },
      { revokedAt: now },
    );

    return {
      status: AccountStatus.DELETED,
      recoveryAvailableUntil: recoveryAvailableUntil.toISOString(),
    };
  }

  async reactivateAccount(dto: ReactivateAccountDto, userAgent?: string) {
    const email = this.normalizeEmail(dto.email);
    const user = await this.userModel.findOne({ email }).exec();
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const valid = await verifyPassword(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.accountStatus === AccountStatus.ACTIVE) {
      throw new BadRequestException('Account is already active');
    }

    if (user.accountStatus === AccountStatus.DELETED && user.deletedAt) {
      const retentionDays =
        this.configService.get<number>('retention.retentionDays') || 30;
      const deadline =
        user.deletedAt.getTime() + retentionDays * 24 * 60 * 60 * 1000;
      if (Date.now() > deadline) {
        throw new ForbiddenException(
          'Account recovery window has expired',
        );
      }
    }

    user.accountStatus = AccountStatus.ACTIVE;
    user.deletedAt = null;
    user.deletionReason = null;
    user.lastLoginAt = new Date();
    await user.save();

    return this.issueTokens(user, undefined, userAgent);
  }

  /**
   * Scheduled permanent purge job (disabled by default via ACCOUNT_PURGE_ENABLED=false).
   */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async runPermanentPurgeJob() {
    const enabled = this.configService.get<boolean>('retention.purgeEnabled');
    if (!enabled) {
      return;
    }

    const retentionDays =
      this.configService.get<number>('retention.retentionDays') || 30;
    const cutoff = new Date(
      Date.now() - retentionDays * 24 * 60 * 60 * 1000,
    );

    const expiredUsers = await this.userModel
      .find({
        accountStatus: AccountStatus.DELETED,
        deletedAt: { $lte: cutoff },
      })
      .limit(50)
      .exec();

    for (const user of expiredUsers) {
      // Transfer shared trips to an eligible remaining member instead of deleting
      const ownedTrips = await this.tripModel
        .find({ ownerId: user._id, deletedAt: null })
        .exec();

      for (const trip of ownedTrips) {
        const otherMember = await this.tripMemberModel
          .findOne({ tripId: trip._id, userId: { $ne: user._id } })
          .sort({ role: 1, joinedAt: 1 })
          .exec();

        if (otherMember) {
          trip.ownerId = otherMember.userId;
          await trip.save();
          otherMember.role = TripRole.OWNER;
          await otherMember.save();
        } else {
          trip.deletedAt = new Date();
          await trip.save();
        }
      }

      await this.tripMemberModel.deleteMany({ userId: user._id });
      await this.refreshTokenModel.deleteMany({ userId: user._id });
      await this.resetTokenModel.deleteMany({ userId: user._id });
      await this.prefModel.deleteMany({ userId: user._id });
      await this.userModel.deleteOne({ _id: user._id });
      this.logger.log(`Permanently purged expired account ${user._id}`);
    }
  }
}
