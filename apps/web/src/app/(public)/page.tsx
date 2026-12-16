import { ArrowRight, Bot, FileCode2 } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-4xl space-y-8 px-6 py-16">
      <div className="space-y-3">
        <Badge variant="default">v2 · Mastra 混合演进控制台</Badge>
        <h1 className="text-3xl font-bold tracking-tight">OpenCodeReview</h1>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Link className="group block" href="/agent-reviews">
          <Card className="h-full transition hover:border-accent/60">
            <CardHeader>
              <div className="flex items-center justify-between">
                <FileCode2 className="size-5 text-accent" />
                <ArrowRight className="size-4 text-muted transition group-hover:translate-x-0.5 group-hover:text-foreground" />
              </div>
              <CardTitle className="pt-2">Mastra 代码评审</CardTitle>
              <CardDescription>
                查看影子/主审任务状态、触发异步评审与审查结构化 Findings
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Badge variant="secondary">/agent-reviews</Badge>
            </CardContent>
          </Card>
        </Link>

        <Link className="group block" href="/agent-schemes">
          <Card className="h-full transition hover:border-accent/60">
            <CardHeader>
              <div className="flex items-center justify-between">
                <Bot className="size-5 text-accent" />
                <ArrowRight className="size-4 text-muted transition group-hover:translate-x-0.5 group-hover:text-foreground" />
              </div>
              <CardTitle className="pt-2">Agent 评审方案</CardTitle>
              <CardDescription>
                管理模型网关、推理强度、密钥变量名与系统提示词方案
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Badge variant="secondary">/agent-schemes</Badge>
            </CardContent>
          </Card>
        </Link>
      </div>
    </main>
  );
}
