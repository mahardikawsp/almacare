import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  CurrentUser,
  type AuthUser,
} from '../common/decorators/current-user.decorator';
import { Idempotent, Public } from '../common/decorators/metadata.decorators';
import { AuthService } from './auth.service';
import {
  ChangePinDto,
  ForgotPinConfirmDto,
  ForgotPinRequestDto,
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
} from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private extractMeta(req: Request) {
    return {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Public()
  @Idempotent()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('register')
  @ApiOperation({ summary: 'Register new account (with starter profile)' })
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.auth.register(dto, this.extractMeta(req));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('login')
  @ApiOperation({ summary: 'Login (multi-device supported)' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto, this.extractMeta(req));
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  @ApiOperation({ summary: 'Rotate refresh token & get new access token' })
  refresh(@Body() dto: RefreshTokenDto) {
    return this.auth.refresh(dto);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('logout')
  @ApiOperation({ summary: 'Logout current device session only' })
  logout(@CurrentUser() user: AuthUser) {
    return this.auth.logout(user.sub, user.sid);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('logout-all')
  @ApiOperation({ summary: 'Logout all active device sessions' })
  logoutAll(@CurrentUser() user: AuthUser) {
    return this.auth.logoutAll(user.sub);
  }

  @ApiBearerAuth()
  @Get('sessions')
  @ApiOperation({ summary: 'List active multi-login device sessions' })
  sessions(@CurrentUser() user: AuthUser) {
    return this.auth.listSessions(user.sub, user.sid);
  }

  @ApiBearerAuth()
  @Delete('sessions/:sessionId')
  @ApiOperation({ summary: 'Revoke a specific device session' })
  revokeSession(
    @CurrentUser() user: AuthUser,
    @Param('sessionId') sessionId: string,
  ) {
    return this.auth.revokeSession(user.sub, sessionId);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('change-pin')
  @ApiOperation({ summary: 'Change PIN while logged in' })
  changePin(@CurrentUser() user: AuthUser, @Body() dto: ChangePinDto) {
    return this.auth.changePin(user.sub, dto);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('forgot-pin/request')
  @ApiOperation({ summary: 'Request 6-digit OTP via WhatsApp (reminder-bot)' })
  forgotPinRequest(@Body() dto: ForgotPinRequestDto) {
    return this.auth.requestForgotPinOtp(dto);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('forgot-pin/confirm')
  @ApiOperation({ summary: 'Confirm OTP and set a new PIN (revokes all sessions)' })
  forgotPinConfirm(@Body() dto: ForgotPinConfirmDto) {
    return this.auth.confirmForgotPinOtp(dto);
  }
}
