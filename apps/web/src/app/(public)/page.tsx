import {
  Activity,
  ArrowRight,
  Bot,
  FileCode2,
  ListChecks,
  ShieldAlert,
} from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

const ENTRY_CARDS = [
  {
    href: '/overview',
    title: '运行概览',
    description: '实时队列、Worker 健康状态、开放问题与最近评审任务',
    icon: Activity,
  },
  {
    href: '/jobs',
    title: '评审任务',
    description: '按状态与关键字筛选存量任务、查看有效结论与触发重审',
    icon: ListChecks,
  },
  {
    href: '/findings',
    title: 'Findings 处置',
    description: '按严重级别与处理状态筛选发现并提交有帮助 / 误报 / 忽略反馈',
    icon: ShieldAlert,
  },
  {
    href: '/agent-reviews',
    title: 'Mastra 代码评审',
    description: '触发异步评审、审查结构化 Findings 与 Shadow 双栏对照',
    icon: FileCode2,
  },
  {
    href: '/agent-schemes',
    title: 'Agent 评审方案',
    description: '管理模型网关、推理强度、密钥变量名与系统提示词方案',
    icon: Bot,
  },
] as const;

export default function HomePage() {
  return (
    <main className="mx-auto max-w-5xl space-y-8 px-6 py-14">
      <div className="space-y-3">
        <Badge variant="default">v2 · Mastra 混合演进控制台</Badge>
        <h1 className="text-3xl font-bold tracking-tight">OpenCodeReview</h1>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {ENTRY_CARDS.map((item) => {
          const Icon = item.icon;
          return (
            <Link className="group block" href={item.href} key={item.href}>
              <Card className="h-full transition hover:border-accent/60">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <Icon className="size-5 text-accent" />
                    <ArrowRight className="size-4 text-muted transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </div>
                  <CardTitle className="pt-2">{item.title}</CardTitle>
                  <CardDescription>{item.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <Badge variant="secondary">{item.href}</Badge>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </main>
  );
}
