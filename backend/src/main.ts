import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

const SCOPES = ['bookkeeping:read', 'bookkeeping:write', 'bookkeeping:admin'];

function issuer(): string {
  return process.env.OAUTH_ISSUER ?? 'https://bookkeeping.zhangyuning.xyz';
}
function tokenUrl(): string {
  return issuer() + '/api/mcp/oauth/token';
}
function authorizeUrl(): string {
  return process.env.OAUTH_AUTHORIZE_URL ?? issuer() + '/oauth/authorize';
}
function mcpUrl(): string {
  return process.env.OAUTH_MCP_URL ?? issuer() + '/api/mcp';
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: true,
    credentials: true,
  });
  // 反代（nginx）后按 X-Forwarded-For 取真实客户端 IP：登录/注册限流依赖 req.ip
  (app.getHttpAdapter() as any)?.getInstance?.()?.set('trust proxy', true);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // OAuth 资源发现端点：挂在域根 /.well-known（GlobalPrefix 之外）。
  // 部署时宿主机 nginx 已把 /api 反代到 backend，此路由由 backend 直接承载；
  // 若未来 nginx 更细粒度代理 .well-known，此处路由与 nginx 目标一致。
  const express = (app.getHttpAdapter() as any)?.getInstance?.();
  if (express) {
    express.get('/.well-known/oauth-protected-resource', (_req: any, res: any) =>
      res.json({
        resource: mcpUrl(),
        authorization_server: issuer() + '/.well-known/oauth-authorization-server',
        scopes_supported: SCOPES,
        bearer_methods_supported: ['header'],
      }),
    );
    express.get('/.well-known/oauth-authorization-server', (_req: any, res: any) =>
      res.json({
        issuer: issuer(),
        authorization_endpoint: authorizeUrl(),
        token_endpoint: tokenUrl(),
        registration_endpoint: issuer() + '/api/mcp/oauth/register',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code'],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: SCOPES,
        token_endpoint_auth_methods_supported: ['none'],
        authorization_response_iss_parameter_supported: true,
      }),
    );
  }

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  console.log(`Backend listening on http://localhost:${port}/api`);
}
await bootstrap();