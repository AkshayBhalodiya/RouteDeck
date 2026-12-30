import { Controller, Get, Headers, Logger, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { Public, ResponseMessage } from '../../common/decorators';
import { AccountPurgeService } from './account-purge.service';

/** True only when CRON_SECRET is set and the header is exactly "Bearer <CRON_SECRET>". */
export function isCronAuthorized(header: string | undefined, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Jobs started by Vercel Cron (see "crons" in vercel.json). Vercel sends
 * `Authorization: Bearer $CRON_SECRET`; without CRON_SECRET every call is refused.
 */
@ApiExcludeController()
@SkipThrottle()
@Controller('internal/cron')
export class CronController {
  private readonly logger = new Logger(CronController.name);

  constructor(
    private readonly purge: AccountPurgeService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('purge-accounts')
  @ResponseMessage('Account purge finished')
  async purgeAccounts(@Headers('authorization') authorization?: string) {
    const secret = process.env.CRON_SECRET;
    if (!isCronAuthorized(authorization, secret)) {
      if (!secret) this.logger.warn('CRON_SECRET is not set, so the account purge cannot run');
      throw new UnauthorizedException('Not allowed');
    }
    const retentionDays = this.config.get<number>('retention.retentionDays') || 30;
    return this.purge.purgeExpired(retentionDays);
  }
}
