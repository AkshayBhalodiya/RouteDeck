import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  CurrentUser,
  Public,
  ResponseMessage,
} from '../../common/decorators';
import { AuthService } from './auth.service';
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

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @ResponseMessage('Registration successful')
  @ApiOperation({ summary: 'Register a new user account' })
  register(
    @Body() dto: RegisterDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.authService.register(dto, userAgent);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @ResponseMessage('Login successful')
  @ApiOperation({ summary: 'Login with email and password' })
  login(@Body() dto: LoginDto, @Headers('user-agent') userAgent?: string) {
    return this.authService.login(dto, userAgent);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Token refreshed successfully')
  @ApiOperation({ summary: 'Rotate refresh token and issue new tokens' })
  refresh(
    @Body() dto: RefreshTokenDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.authService.refresh(dto, userAgent);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ResponseMessage('Logged out successfully')
  @ApiOperation({ summary: 'Logout and revoke current refresh session' })
  logout(@CurrentUser('id') userId: string, @Body() dto: RefreshTokenDto) {
    return this.authService.logout(userId, dto);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ResponseMessage('All sessions revoked successfully')
  @ApiOperation({ summary: 'Logout from all devices' })
  logoutAll(@CurrentUser('id') userId: string) {
    return this.authService.logoutAll(userId);
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @ResponseMessage('User retrieved successfully')
  @ApiOperation({ summary: 'Get authenticated user summary' })
  getMe(@CurrentUser('id') userId: string) {
    return this.authService.getMe(userId);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 900_000 } })
  @ResponseMessage('If an account exists, password reset instructions will be sent')
  @ApiOperation({ summary: 'Request password reset instructions' })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @ResponseMessage('Password reset successfully')
  @ApiOperation({ summary: 'Reset password using reset token' })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Public()
  @Post('reactivate')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @ResponseMessage('Account reactivated successfully')
  @ApiOperation({ summary: 'Reactivate a deactivated or soft-deleted account' })
  reactivate(
    @Body() dto: ReactivateAccountDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.authService.reactivateAccount(dto, userAgent);
  }

  @Post('deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ResponseMessage('Account deactivated successfully')
  @ApiOperation({ summary: 'Deactivate current user account' })
  deactivate(
    @CurrentUser('id') userId: string,
    @Body() dto: DeactivateAccountDto,
  ) {
    return this.authService.deactivateAccount(userId, dto);
  }

  @Delete('account')
  @ApiBearerAuth('access-token')
  @ResponseMessage('Account deletion request received')
  @ApiOperation({ summary: 'Soft-delete current user account (30-day recovery)' })
  deleteAccount(
    @CurrentUser('id') userId: string,
    @Body() dto: DeleteAccountDto,
  ) {
    return this.authService.deleteAccount(userId, dto);
  }
}
