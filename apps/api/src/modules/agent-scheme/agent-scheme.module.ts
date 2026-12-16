import { Module } from '@nestjs/common';
import { AgentSchemeController } from './agent-scheme.controller';
import { AgentSchemeService } from './application/agent-scheme.service';
import { AGENT_SCHEME_REPOSITORY } from './domain/agent-scheme.repository';
import { AgentSchemePrismaRepository } from './infrastructure/agent-scheme.prisma.repository';

@Module({
  controllers: [AgentSchemeController],
  providers: [
    AgentSchemeService,
    {
      provide: AGENT_SCHEME_REPOSITORY,
      useClass: AgentSchemePrismaRepository,
    },
  ],
  exports: [AgentSchemeService],
})
export class AgentSchemeModule {}
