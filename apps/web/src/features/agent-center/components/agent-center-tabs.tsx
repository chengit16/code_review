'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AgentCapabilitiesTab } from './agent-capabilities-tab';
import { AgentEvolutionTab } from './agent-evolution-tab';
import { AgentMastraTab } from './agent-mastra-tab';
import { AgentSchemesTab } from './agent-schemes-tab';

type AgentTab = 'schemes' | 'capabilities' | 'evolution' | 'mastra';

const VALID_TABS = new Set<AgentTab>([
  'schemes',
  'capabilities',
  'evolution',
  'mastra',
]);

/** 自建 Agent 四标签融合中心：完整保留 8781 三标签并新增 Tab 4「Mastra v2 引擎」。 */
export function AgentCenterTabs() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

  const section = searchParams.get('tab') ?? searchParams.get('agent_section');
  const rawTab =
    section === 'skills' || section === 'mcp' ? 'capabilities' : section;
  const activeTab: AgentTab =
    rawTab && VALID_TABS.has(rawTab as AgentTab)
      ? (rawTab as AgentTab)
      : 'schemes';

  function handleTabChange(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.delete('agent_section');
    if (next === 'schemes') params.delete('tab');
    else params.set('tab', next);
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <Tabs onValueChange={handleTabChange} value={activeTab}>
      <TabsList className="flex-wrap">
        <TabsTrigger value="schemes">评审方案与影子设置</TabsTrigger>
        <TabsTrigger value="capabilities">能力库 (Skill / MCP)</TabsTrigger>
        <TabsTrigger value="evolution">追平度与进化</TabsTrigger>
        <TabsTrigger value="mastra">Mastra v2 引擎</TabsTrigger>
      </TabsList>

      <TabsContent className="pt-3" value="schemes">
        <AgentSchemesTab canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="pt-3" value="capabilities">
        <AgentCapabilitiesTab canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="pt-3" value="evolution">
        <AgentEvolutionTab canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="pt-3" value="mastra">
        <AgentMastraTab />
      </TabsContent>
    </Tabs>
  );
}
