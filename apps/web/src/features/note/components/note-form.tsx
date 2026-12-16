'use client';

import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseProblemDetails } from '@/lib/api';
import { useCreateNote } from '../api/mutations';
import { noteFormSchema } from '../schema';

/**
 * 示例写表单：默认未挂载到页面；写接口受 JWT 保护，接入登录后再引用。
 * 交互组件：写操作只经 feature/api，不直接拼请求。
 */
export function NoteForm() {
  const [title, setTitle] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const create = useCreateNote();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const parsed = noteFormSchema.safeParse({ title });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? '输入无效');
      return;
    }
    setValidationError(null);
    create.mutate(parsed.data, { onSuccess: () => setTitle('') });
  }

  const apiProblem =
    create.error === null ? null : parseProblemDetails(create.error);
  const titleError = validationError ?? apiProblem?.fieldErrors.title ?? null;

  return (
    <form
      className="rounded-lg border border-border bg-surface p-5"
      onSubmit={handleSubmit}
    >
      <label className="block text-sm text-muted" htmlFor="note-title">
        新建笔记
      </label>
      <div className="mt-2 flex gap-2">
        <Input
          aria-invalid={titleError !== null}
          id="note-title"
          onChange={(event) => setTitle(event.target.value)}
          placeholder="标题"
          value={title}
        />
        <Button disabled={create.isPending} type="submit">
          {create.isPending ? '提交中' : '创建'}
        </Button>
      </div>
      {titleError === null ? null : (
        <p className="mt-2 text-sm text-danger" role="alert">
          {titleError}
        </p>
      )}
      {apiProblem !== null && titleError === null ? (
        <p className="mt-2 text-sm text-danger" role="alert">
          {apiProblem.message}
        </p>
      ) : null}
    </form>
  );
}
