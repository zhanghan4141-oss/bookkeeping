import { Body, Controller, Get, HttpException, HttpStatus, Patch, Post, Req } from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { AuthService } from './auth.service.js';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './dto/auth.dto.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post('register')
  register(@Req() req: any, @Body() dto: RegisterDto) {
    const ip = req.ip ?? 'unknown';
    this.guardRate(`register:ip:${ip}`, 5);
    this.guardRate(`register:email:${dto.email}`, 3);
    return this.authService.register(dto);
  }

  @Public()
  @Post('login')
  login(@Req() req: any, @Body() dto: LoginDto) {
    const ip = req.ip ?? 'unknown';
    this.guardRate(`login:ip:${ip}`, 10);
    this.guardRate(`login:email:${dto.email}`, 5);
    return this.authService.login(dto);
  }

  @Public()
  @Post('refresh')
  refresh(@Req() req: any, @Body() dto: RefreshDto) {
    const ip = req.ip ?? 'unknown';
    this.guardRate(`refresh:ip:${ip}`, 30);
    return this.authService.refresh(dto.refreshToken);
  }

  @Public()
  @Post('forgot-password')
  forgotPassword(@Req() req: any, @Body() dto: ForgotPasswordDto) {
    const ip = req.ip ?? 'unknown';
    this.guardRate(`forgot:ip:${ip}`, 5);
    this.guardRate(`forgot:email:${dto.email}`, 3);
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  resetPassword(@Req() req: any, @Body() dto: ResetPasswordDto) {
    const ip = req.ip ?? 'unknown';
    this.guardRate(`reset:ip:${ip}`, 10);
    this.guardRate(`reset:email:${dto.email}`, 5);
    return this.authService.resetPassword(dto);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.authService.me(user.id);
  }

  /** 更新个人资料（昵称 / 头像） */
  @Patch('me')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(user.id, dto);
  }

  /** 修改登录密码：校验原密码，成功后吊销所有旧 refresh token */
  @Patch('me/password')
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(user.id, dto);
  }

  private guardRate(key: string, max: number) {
    if (this.rateLimit.hit(key, max, 60_000)) {
      throw new HttpException('尝试过于频繁，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
