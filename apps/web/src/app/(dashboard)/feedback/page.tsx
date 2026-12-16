import { FeedbackWorkbench } from '@/features/feedback/components/feedback-workbench';

export const dynamic = 'force-dynamic';

export default function FeedbackPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">反馈与有效性分析</h1>
      <FeedbackWorkbench />
    </main>
  );
}
