'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useWorkspaceSession } from '@/components/layout/workspace-shell';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AccessAuthPanel } from './access-auth-panel';
import { FeishuTargetsPanel } from './feishu-targets-panel';
import { FeedbackConfigPanel } from './feedback-config-panel';
import { ModelProfilesPanel } from './model-profiles-panel';

type SettingsTab = 'model' | 'feishu' | 'feedback' | 'users';

const VALID_TABS = new Set<SettingsTab>([
  'model',
  'feishu',
  'feedback',
  'users',
]);

/** 系统设置支持 URL 标签同步和旧地址跳转。 */
export function SystemSettingsTabs() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null);

  const rawTab = searchParams.get('tab') ?? 'model';

  useEffect(() => {
    if (rawTab !== 'rules' && rawTab !== 'agent') return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete('tab');
    const path = rawTab === 'rules' ? '/review-rules' : '/agent';
    const query = params.toString();
    router.replace(query ? `${path}?${query}` : path);
  }, [rawTab, router, searchParams]);

  const activeTab: SettingsTab = VALID_TABS.has(rawTab as SettingsTab)
    ? (rawTab as SettingsTab)
    : 'model';

  function handleTabChange(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <Tabs onValueChange={handleTabChange} value={activeTab}>
      <div className="mb-5 flex min-h-[70px] flex-col items-start justify-between gap-3 border-b border-border pb-5 sm:flex-row">
        <h1 className="text-2xl font-bold tracking-tight">系统设置</h1>
        <div ref={setActionHost} />
      </div>
      <TabsList aria-label="系统设置分类" variant="underline">
        <TabsTrigger variant="underline" value="model">
          评审模型
        </TabsTrigger>
        <TabsTrigger variant="underline" value="feishu">
          飞书通知
        </TabsTrigger>
        <TabsTrigger variant="underline" value="feedback">
          优化反馈联动
        </TabsTrigger>
        <TabsTrigger variant="underline" value="users">
          访问权限
        </TabsTrigger>
      </TabsList>

      <TabsContent className="pt-3" value="model">
        <ModelProfilesPanel actionHost={actionHost} canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="pt-3" value="feishu">
        <FeishuTargetsPanel actionHost={actionHost} canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="pt-3" value="feedback">
        <FeedbackConfigPanel canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="pt-3" value="users">
        <AccessAuthPanel canEdit={session.canEdit} />
      </TabsContent>
    </Tabs>
  );
}
