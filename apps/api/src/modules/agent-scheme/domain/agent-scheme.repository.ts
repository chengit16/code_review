import type { Page, PageQuery } from '@ocr/shared';
import type { AgentScheme } from './agent-scheme.entity';

export const AGENT_SCHEME_REPOSITORY = Symbol('AGENT_SCHEME_REPOSITORY');

export interface AgentSchemeRepository {
  list(
    params: PageQuery & { onlyActive?: boolean },
  ): Promise<Page<AgentScheme>>;
  findById(id: string): Promise<AgentScheme | null>;
  findDefault(): Promise<AgentScheme | null>;
  findByName(name: string): Promise<AgentScheme | null>;
  save(scheme: AgentScheme): Promise<AgentScheme>;
  update(scheme: AgentScheme): Promise<AgentScheme>;
  softDelete(id: string): Promise<boolean>;
}
