import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @IsEmail({}, { message: '邮箱格式不正确' })
  email!: string;

  @IsString()
  @MinLength(6, { message: '密码至少 6 位' })
  password!: string;

  @IsNotEmpty({ message: '昵称不能为空' })
  @IsString()
  nickname!: string;
}

/** 更新个人资料（昵称 / 头像） */
export class UpdateProfileDto {
  @IsOptional()
  @IsNotEmpty({ message: '昵称不能为空' })
  @IsString()
  @MaxLength(32, { message: '昵称不能超过 32 个字符' })
  nickname?: string;

  /** 头像 data URL（前端压缩至 ~64KB 内）；null = 清除头像 */
  @IsOptional()
  @IsString()
  @MaxLength(300000, { message: '头像图片过大' })
  avatarUrl?: string | null;
}

export class LoginDto {
  @IsEmail({}, { message: '邮箱格式不正确' })
  email!: string;

  @IsString()
  @IsNotEmpty({ message: '密码不能为空' })
  password!: string;
}

export class RefreshDto {
  @IsString()
  @IsNotEmpty({ message: 'refreshToken 不能为空' })
  refreshToken!: string;
}

/** 修改登录密码（校验原密码后更新，并吊销所有旧 refresh token） */
export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty({ message: '原密码不能为空' })
  oldPassword!: string;

  @IsString()
  @MinLength(6, { message: '新密码至少 6 位' })
  newPassword!: string;
}

/** 忘记密码：请求发送邮箱验证码（不泄露邮箱是否已注册） */
export class ForgotPasswordDto {
  @IsEmail({}, { message: '邮箱格式不正确' })
  email!: string;
}

/** 重置密码：邮箱 + 验证码 + 新密码 */
export class ResetPasswordDto {
  @IsEmail({}, { message: '邮箱格式不正确' })
  email!: string;

  @IsString()
  @IsNotEmpty({ message: '验证码不能为空' })
  code!: string;

  @IsString()
  @MinLength(6, { message: '新密码至少 6 位' })
  newPassword!: string;
}
