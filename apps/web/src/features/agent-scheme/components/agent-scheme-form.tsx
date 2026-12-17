'use client';

import { REASONING_EFFORTS, type ReasoningEffort } from '@ocr/shared';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { parseProblemDetails } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCreateAgentScheme } from '../api/mutations';
import { agentSchemeFormSchema } from '../schema';

/** 新建 Mastra 评审方案表单。 */
export function AgentSchemeForm() {
  const [name, setName] = useState('');
  const [modelName, setModelName] = useState('gpt-5.4');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [reasoningEffort, setReasoningEffort] =
    useState<ReasoningEffort>('MEDIUM');
  const [systemPrompt, setSystemPrompt] = useState(
    '你是资深代码评审专家，重点识别安全漏洞、并发竞态与数据一致性风险，输出结构化高置信度问题。',
  );
  const [isDefault, setIsDefault] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const create = useCreateAgentScheme();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const parsed = agentSchemeFormSchema.safeParse({
      name,
      description: '',
      modelName,
      baseUrl,
      apiKey,
      reasoningEffort,
      systemPrompt,
      maxSteps: 6,
      isDefault,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? '表单输入无效');
      return;
    }
    setFormError(null);
    create.mutate(
      {
        name: parsed.data.name,
        description: parsed.data.description,
        modelName: parsed.data.modelName,
        baseUrl: parsed.data.baseUrl.length === 0 ? null : parsed.data.baseUrl,
        apiKey: parsed.data.apiKey.length === 0 ? null : parsed.data.apiKey,
        reasoningEffort: parsed.data.reasoningEffort,
        systemPrompt: parsed.data.systemPrompt,
        maxSteps: parsed.data.maxSteps,
        isDefault: parsed.data.isDefault,
      },
      {
        onSuccess: () => {
          setName('');
          setApiKey('');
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
        <CardTitle>新建评审方案</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="scheme-name"
              >
                方案名称
              </label>
              <Input
                id="scheme-name"
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：核心后端安全与并发评审"
                value={name}
              />
            </div>

            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="scheme-model"
              >
                模型名称
              </label>
              <Input
                id="scheme-model"
                onChange={(event) => setModelName(event.target.value)}
                value={modelName}
              />
            </div>

            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-muted"
                htmlFor="scheme-base-url"
              >
                自定义网关地址（可选）
              </label>
              <Input
                id="scheme-base-url"
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://gateway.internal/v1"
                value={baseUrl}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  className="block text-xs font-medium text-muted"
                  htmlFor="scheme-api-key"
                >
                  API Key（加密存储，可选）
                </label>
                <Input
                  autoComplete="new-password"
                  id="scheme-api-key"
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder="直接粘贴模型 API Key（留空则回退环境变量）"
                  type="password"
                  value={apiKey}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  className="block text-xs font-medium text-muted"
                  htmlFor="scheme-effort"
                >
                  推理强度
                </label>
                <select
                  className={cn(
                    'h-9 w-full rounded-lg border border-border bg-bg px-3',
                    'text-sm text-foreground outline-none focus:border-accent',
                  )}
                  id="scheme-effort"
                  onChange={(event) =>
                    setReasoningEffort(event.target.value as ReasoningEffort)
                  }
                  value={reasoningEffort}
                >
                  {REASONING_EFFORTS.map((effort) => (
                    <option key={effort} value={effort}>
                      {effort}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              className="block text-xs font-medium text-muted"
              htmlFor="scheme-prompt"
            >
              系统提示词
            </label>
            <textarea
              className={cn(
                'min-h-24 w-full rounded-lg border border-border bg-bg p-3',
                'text-sm text-foreground outline-none focus:border-accent',
              )}
              id="scheme-prompt"
              onChange={(event) => setSystemPrompt(event.target.value)}
              value={systemPrompt}
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <label
              className="inline-flex items-center gap-2 text-sm text-foreground"
              htmlFor="scheme-default"
            >
              <input
                checked={isDefault}
                id="scheme-default"
                onChange={(event) => setIsDefault(event.target.checked)}
                type="checkbox"
              />
              <span>设为默认评审方案</span>
            </label>
            <Button disabled={create.isPending} type="submit">
              {create.isPending ? '保存中' : '保存方案'}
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
