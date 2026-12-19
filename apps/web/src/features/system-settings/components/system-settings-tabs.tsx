'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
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

/** 系统设置 4 标签容器：1:1 对齐 8781，支持 URL ?tab= 同步及历史 ?tab=rules/agent 自动跳转。 */
export function SystemSettingsTabs() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const session = useWorkspaceSession();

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
      <TabsList aria-label="系统设置分类" className="flex-wrap">
        <TabsTrigger value="model">评审模型</TabsTrigger>
        <TabsTrigger value="feishu">飞书通知</TabsTrigger>
        <TabsTrigger value="feedback">优化反馈联动</TabsTrigger>
        <TabsTrigger value="users">访问权限</TabsTrigger>
      </TabsList>

      <TabsContent className="pt-3" value="model">
        <ModelProfilesPanel canEdit={session.canEdit} />
      </TabsContent>
      <TabsContent className="pt-3" value="feishu">
        <FeishuTargetsPanel canEdit={session.canEdit} />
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
