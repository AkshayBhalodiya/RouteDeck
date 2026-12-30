import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TripMembersModule } from '../trip-members/trip-members.module';
import { AuthController } from './auth.controller';
import { AccountPurgeService } from './account-purge.service';
import { AuthService } from './auth.service';
import { CronController } from './cron.controller';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [PassportModule, JwtModule.register({}), TripMembersModule],
  controllers: [AuthController, CronController],
  providers: [AuthService, AccountPurgeService, JwtStrategy],
  exports: [AuthService],
})
export class AuthModule {}
