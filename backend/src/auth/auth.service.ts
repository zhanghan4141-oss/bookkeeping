import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomInt } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../common/mail/mail.service.js';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './dto/auth.dto.js';

/** 验证码 sha256（明文不落库，与 MCP token 同思路） */
function hashCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly mail: MailService,
  ) {}

  async register(dto: RegisterDto) {
    const exists = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (exists) throw new ConflictException('注册失败，请稍后重试');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        nickname: dto.nickname,
        reminderSetting: {
          create: { email: dto.email },
        },
      },
    });

    return {
      user: this.safeUser(user),
      ...this.signTokens(user),
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user) throw new UnauthorizedException('邮箱或密码错误');

    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('邮箱或密码错误');

    return {
      user: this.safeUser(user),
      ...this.signTokens(user),
    };
  }

  async refresh(refreshToken: string) {
    try {
      const payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
      });
      if (!user) throw new UnauthorizedException('用户不存在');
      // 改密码后 tokenVersion 已 +1，旧 refresh token 携带旧版本号 → 拒绝
      if ((payload.tokenVersion ?? 0) !== user.tokenVersion) {
        throw new UnauthorizedException('登录已过期，请重新登录');
      }

      return {
        user: this.safeUser(user),
        ...this.signTokens(user),
      };
    } catch {
      throw new UnauthorizedException('登录已过期，请重新登录');
    }
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');
    return this.safeUser(user);
  }

  /** 更新个人资料（昵称 / 头像）；返回安全用户对象 */
  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const data: { nickname?: string; avatarUrl?: string | null } = {};
    if (dto.nickname !== undefined) data.nickname = dto.nickname.trim();
    if (dto.avatarUrl !== undefined) data.avatarUrl = dto.avatarUrl;
    if (data.nickname === '') throw new UnauthorizedException('昵称不能为空');
    const user = await this.prisma.user.update({ where: { id: userId }, data });
    return this.safeUser(user);
  }

  /** 修改登录密码：校验原密码后更新，并 tokenVersion +1 吊销所有旧 refresh token */
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');

    const ok = await bcrypt.compare(dto.oldPassword, user.passwordHash);
    if (!ok) throw new UnauthorizedException('原密码错误');

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    return { success: true };
  }

  /** 忘记密码：发送 6 位邮箱验证码。邮箱未注册也返回成功，避免枚举。 */
  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user) return { success: true };

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // 使该用户旧验证码一次性作废，保证同一时间只有一个有效验证码
    await this.prisma.passwordReset.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    await this.prisma.passwordReset.create({
      data: {
        userId: user.id,
        codeHash: hashCode(code),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
    await this.mail.send(
      dto.email,
      '记账本 - 重置密码验证码',
      `<p>你的重置密码验证码是：<strong style="font-size:20px">${code}</strong></p>` +
        `<p>15 分钟内有效。如非本人操作，请忽略本邮件。</p>`,
    );
    return { success: true };
  }

  /** 重置密码：验证码校验通过后更新密码，并 tokenVersion +1 吊销所有旧 token */
  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user) throw new UnauthorizedException('验证码错误或已过期');

    const record = await this.prisma.passwordReset.findFirst({
      where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!record || record.codeHash !== hashCode(dto.code)) {
      throw new UnauthorizedException('验证码错误或已过期');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.$transaction([
      this.prisma.passwordReset.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      }),
    ]);
    return { success: true };
  }

  private signTokens(user: {
    id: string;
    email: string;
    nickname: string;
    tokenVersion: number;
  }) {
    const payload = {
      sub: user.id,
      email: user.email,
      nickname: user.nickname,
      tokenVersion: user.tokenVersion,
    };
    return {
      accessToken: this.jwtService.sign(payload, {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: (process.env.JWT_ACCESS_EXPIRES_IN ??
          '15m') as unknown as number,
      }),
      refreshToken: this.jwtService.sign(payload, {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN ??
          '30d') as unknown as number,
      }),
    };
  }

  private safeUser(user: {
    id: string;
    email: string;
    nickname: string;
    avatarUrl: string | null;
    createdAt: Date;
  }) {
    return {
      id: user.id,
      email: user.email,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
    };
  }
}
