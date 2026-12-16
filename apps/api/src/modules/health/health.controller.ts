import { Controller, Get, UseFilters } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  HealthCheck,
  type HealthCheckResult,
  HealthCheckService,
  PrismaHealthIndicator,
} from '@nestjs/terminus';
import { Public } from '../../pipeline/decorators';
import { HealthCheckExceptionFilter } from '../../pipeline/filters';
import { PrismaService } from '../../platform/prisma';

type PrismaPingClient = Parameters<PrismaHealthIndicator['pingCheck']>[1];

/** 运维探针：不带前缀，不走业务管线；503 只输出状态，不泄露数据库拓扑。 */
@Public()
@ApiExcludeController()
@UseFilters(HealthCheckExceptionFilter)
@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaHealth: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
  ) {}

  /** 进程存活：不查任何依赖。 */
  @Get('healthz')
  @HealthCheck({ swaggerDocumentation: false })
  liveness(): Promise<HealthCheckResult> {
    return this.health.check([]);
  }

  /** 就绪：数据库可达返回 200，否则 503。 */
  @Get('readyz')
  @HealthCheck({ swaggerDocumentation: false })
  readiness(): Promise<HealthCheckResult> {
    return this.health.check([
      () =>
        this.prismaHealth
          .pingCheck('database', this.prisma as unknown as PrismaPingClient)
          .withTimeout('2s'),
    ]);
  }
}
