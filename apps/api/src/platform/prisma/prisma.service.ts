import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../../config/env';
import { Prisma, PrismaClient } from './generated/client';

/**
 * 数据库适配器：Prisma 7 经 driver adapter（@prisma/adapter-pg）建立连接。
 * 启动不自动连接：healthz 必须在数据库缺席时仍可启动，可用性由 readyz 探测。
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({
      adapter: new PrismaPg(
        { connectionString: env.DATABASE_URL },
        { schema: env.DATABASE_SCHEMA },
      ),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * 事务边界：回调内所有写操作要么全成要么全滚。
   * @param fn - 使用事务客户端的写操作。
   * @returns 回调结果。
   */
  withTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.$transaction((tx) => fn(tx));
  }
}
