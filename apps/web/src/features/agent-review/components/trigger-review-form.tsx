'use client';

import { REVIEW_RUN_MODES, type ReviewRunMode } from '@ocr/shared';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCreateAgentReview } from '../api/mutations';
import { triggerReviewFormSchema } from '../schema';

/** 手动入队 Mastra 异步评审表单（影子对比 / 主审）。 */
export function TriggerReviewForm() {
  const [repositoryPath, setRepositoryPath] = useState('');
  const [mrIid, setMrIid] = useState('');
  const [commitSha, setCommitSha] = useState('');
  const [mode, setMode] = useState<ReviewRunMode>('SHADOW');
  const [legacyJobId, setLegacyJobId] = useState('');
  const [diffContent, setDiffContent] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const create = useCreateAgentReview();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const parsed = triggerReviewFormSchema.safeParse({
      repositoryPath,
      mrIid,
      commitSha,
      mode,
      legacyJobId,
      diffContent,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? '输入无效');
      return;
    }
    setFormError(null);
    create.mutate(
      {
        repositoryPath: parsed.data.repositoryPath,
        mrIid:
          parsed.data.mrIid.length === 0 ? null : Number(parsed.data.mrIid),
        commitSha: parsed.data.commitSha,
        mode: parsed.data.mode,
        legacyJobId:
          parsed.data.legacyJobId.length === 0 ? null : parsed.data.legacyJobId,
        diffContent: parsed.data.diffContent,
      },
      {
        onSuccess: () => {
          setDiffContent('');
          setCommitSha('');
        },
      },
    );
  }

  const apiProblem =
    create.error === null ? null : parseProblemDetails(create.error);
  const message = formError ?? apiProblem?.message ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>入队 Mastra 评审任务</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="review-repo"
              >
                仓库路径
              </label>
              <Input
                id="review-repo"
                onChange={(event) => setRepositoryPath(event.target.value)}
                placeholder="group/project"
                value={repositoryPath}
              />
            </div>

            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="review-sha"
              >
                提交 SHA
              </label>
              <Input
                id="review-sha"
                onChange={(event) => setCommitSha(event.target.value)}
                placeholder="例如 dc222a6"
                value={commitSha}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <label
                  className="block text-xs font-medium text-muted"
                  htmlFor="review-mr"
                >
                  MR 编号
                </label>
                <Input
                  id="review-mr"
                  onChange={(event) => setMrIid(event.target.value)}
                  placeholder="可选"
                  value={mrIid}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  className="block text-xs font-medium text-muted"
                  htmlFor="review-mode"
                >
                  执行模式
                </label>
                <select
                  className={cn(
                    'h-9 w-full rounded-lg border border-border bg-bg px-2',
                    'text-sm text-foreground outline-none focus:border-accent',
                  )}
                  id="review-mode"
                  onChange={(event) =>
                    setMode(event.target.value as ReviewRunMode)
                  }
                  value={mode}
                >
                  {REVIEW_RUN_MODES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="review-legacy-job"
              >
                存量对照 Job ID
              </label>
              <Input
                id="review-legacy-job"
                onChange={(event) => setLegacyJobId(event.target.value)}
                placeholder="Shadow 对照可选"
                value={legacyJobId}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              className="block text-xs font-medium text-muted"
              htmlFor="review-diff"
            >
              Unified Diff 快照
            </label>
            <textarea
              className={cn(
                'min-h-32 w-full rounded-lg border border-border bg-bg p-3',
                'font-mono text-xs text-foreground outline-none focus:border-accent',
              )}
              id="review-diff"
              onChange={(event) => setDiffContent(event.target.value)}
              placeholder={
                '+++ b/src/example.ts\n@@ -1,1 +1,2 @@\n+const value = 1;'
              }
              value={diffContent}
            />
          </div>

          <div className="flex items-center justify-end">
            <Button disabled={create.isPending} type="submit">
              {create.isPending ? '入队中' : '提交异步评审'}
            </Button>
          </div>

          {message === null ? null : (
            <p className="text-sm text-danger" role="alert">
              {message}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
