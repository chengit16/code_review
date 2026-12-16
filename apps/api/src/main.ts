import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from './app.module';
import { setupApp } from './app.setup';
import { env } from './config/env';
import { applyProblemDetailsContract } from './openapi';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  app.useLogger(app.get(Logger));
  setupApp(app);
  // SIGTERM/SIGINT 时触发 onModuleDestroy，Prisma 连接才能正常断开
  app.enableShutdownHooks();

  const config = new DocumentBuilder()
    .setTitle('OpenCodeReview API')
    .setVersion('1')
    .setOpenAPIVersion('3.1.0')
    .addBearerAuth()
    .build();
  const document = applyProblemDetailsContract(
    cleanupOpenApiDoc(SwaggerModule.createDocument(app, config), {
      version: '3.1',
    }),
  );
  // 文档端点仅非生产注册；生产契约 diff 走离线导出
  if (process.env.NODE_ENV !== 'production') {
    SwaggerModule.setup('api/v1/docs', app, document);
  }

  const server = await app.listen(env.PORT);
  // 高于常见反代（Nginx/ALB 默认 60s），避免长连接复用偶发 502
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

void bootstrap().catch((error: unknown) => {
  console.error('[bootstrap] 启动失败:', error);
  process.exit(1);
});
