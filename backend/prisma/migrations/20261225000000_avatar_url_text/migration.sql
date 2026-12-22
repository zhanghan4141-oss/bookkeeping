-- 头像存 data URL（~64KB），varchar(191) 不够，改 TEXT
ALTER TABLE `User` MODIFY `avatarUrl` TEXT NULL;
