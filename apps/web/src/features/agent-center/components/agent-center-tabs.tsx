'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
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

export function AgentCenterTabs() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null);

  const section = searchParams.get('tab') ?? searchParams.get('agent_section');
  const rawTab =
    section === 'skills' || section === 'mcp' ? 'capabilities' : section;
  const activeTab: AgentTab =
    rawTab && VALID_TABS.has(rawTab as AgentTab)
      ? (rawTab as AgentTab)
      : 'schemes';

  function handleTabChange(next: string) {
    const params = new URLSearchParams(window.location.search);
    params.delete('agent_section');
    if (next === 'schemes') params.delete('tab');
    else params.set('tab', next);
    const query = params.toString();
    window.history.pushState(
      null,
      '',
      query ? `${pathname}?${query}` : pathname,
    );
  }

  return (
    <Tabs onValueChange={handleTabChange} value={activeTab}>
      <div className="mb-4 flex min-h-[70px] flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
        <h1 className="text-2xl font-bold tracking-tight">自建 Agent</h1>
        <div className="flex items-center gap-2" ref={setActionHost} />
      </div>
      <TabsList
        className="gap-x-3 [&>button]:h-9 [&>button]:px-0 [&>button]:py-0 [&>button]:text-xs"
        variant="underline"
      >
        <TabsTrigger variant="underline" value="schemes">
          评审方案
        </TabsTrigger>
        <TabsTrigger variant="underline" value="capabilities">
          能力库
        </TabsTrigger>
        <TabsTrigger variant="underline" value="evolution">
          追平度与进化
        </TabsTrigger>
        <TabsTrigger variant="underline" value="mastra">
          Mastra v2 引擎
        </TabsTrigger>
      </TabsList>

      <TabsContent className="mt-4" value="schemes">
        <AgentSchemesTab actionHost={actionHost} canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="mt-4" value="capabilities">
        <AgentCapabilitiesTab canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="mt-4" value="evolution">
        <AgentEvolutionTab canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="mt-4" value="mastra">
        <AgentMastraTab />
      </TabsContent>
    </Tabs>
  );
}
