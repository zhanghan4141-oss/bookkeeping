-- 刷新令牌吊销：改密码时 +1 使旧 refresh token 失效
ALTER TABLE `User` ADD COLUMN `tokenVersion` INT NOT NULL DEFAULT 0;
