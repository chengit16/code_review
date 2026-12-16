import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { env } from './config/env';
import { AgentReviewService } from './modules/agent-review/application/agent-review.service';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 独立 Mastra 评审 Worker 进程：不监听 HTTP 端口，按租约轮询 v2.agent_review_runs 异步执行。
 * 传入 --once 时只消费一条任务即退出，便于定时任务或冒烟验证。
 */
async function bootstrapWorker(): Promise<void> {
  const once = process.argv.includes('--once');
  const workerId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const app = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });
  const logger = app.get(Logger);
  app.useLogger(logger);
  app.enableShutdownHooks();

  const reviewService = app.get(AgentReviewService);
  let stopping = false;

  const stop = (signal: string): void => {
    logger.log({ signal, workerId }, '收到停机信号，等待当前评审任务收尾');
    stopping = true;
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));

  logger.log(
    {
      workerId,
      once,
      pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
      leaseMs: env.WORKER_LEASE_MS,
      mockMode: env.MASTRA_MOCK_MODE,
    },
    'Mastra 评审 Worker 已启动',
  );

  try {
    do {
      const processed = await reviewService.processNextQueuedRun(
        workerId,
        env.WORKER_LEASE_MS,
      );
      if (processed !== null) {
        logger.log({ workerId, ...processed }, '完成一条 Mastra 评审任务');
        if (once) break;
        continue;
      }
      if (once) break;
      await sleep(env.WORKER_POLL_INTERVAL_MS);
    } while (!stopping);
  } finally {
    await app.close();
  }
}

void bootstrapWorker().catch((error: unknown) => {
  console.error('[worker] 致命错误:', error);
  process.exit(1);
});
