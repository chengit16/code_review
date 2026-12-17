'use client';

import { type FormEvent, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { parseProblemDetails } from '@/lib/api';
import { useCreateRepositoryMutation } from '../api/mutations';

const createRepoSchema = z.object({
  name: z.string().trim().min(1, '仓库名称不能为空').max(120),
  project_id: z.string().trim().regex(/^\d+$/, 'Project ID 必须为正整数'),
  gitlab_url: z.string().trim().url('请输入合法 GitLab URL'),
  remote_url: z.string().trim().min(1, 'Git 远端地址不能为空'),
  target_branch: z.string().trim().min(1, '目标分支不能为空').max(80),
});

/** 新增接入仓库表单。 */
export function RepositoryCreateForm({
  defaultExpanded = false,
  onSuccess,
}: {
  defaultExpanded?: boolean;
  onSuccess?: () => void;
} = {}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [gitlabUrl, setGitlabUrl] = useState('https://gitlab.example.com');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [targetBranch, setTargetBranch] = useState('main');
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useCreateRepositoryMutation();

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice(null);
    setFormError(null);
    const parsed = createRepoSchema.safeParse({
      name,
      project_id: projectId,
      gitlab_url: gitlabUrl,
      remote_url: remoteUrl,
      target_branch: targetBranch,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? '表单校验失败');
      return;
    }
    try {
      await mutation.mutateAsync({
        name: parsed.data.name,
        project_id: Number(parsed.data.project_id),
        gitlab_url: parsed.data.gitlab_url,
        remote_url: parsed.data.remote_url,
        target_branch: parsed.data.target_branch,
      });
      setNotice(`仓库 ${parsed.data.name} 已接入`);
      setName('');
      setProjectId('');
      setRemoteUrl('');
      setExpanded(false);
      onSuccess?.();
    } catch (err) {
      setFormError(parseProblemDetails(err).message);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>接入新仓库</CardTitle>
        <Button
          onClick={() => setExpanded((prev) => !prev)}
          size="sm"
          variant="outline"
        >
          {expanded ? '收起表单' : '新增仓库'}
        </Button>
      </CardHeader>
      {notice ? (
        <CardContent className="pt-0">
          <p className="text-xs text-foreground">{notice}</p>
        </CardContent>
      ) : null}
      {expanded ? (
        <CardContent className="space-y-3">
          {formError ? (
            <p className="text-xs text-danger" role="alert">
              {formError}
            </p>
          ) : null}
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={onSubmit}>
            <div className="space-y-1">
              <label
                className="text-xs font-medium text-muted"
                htmlFor="repo-name"
              >
                仓库名称
              </label>
              <Input
                id="repo-name"
                onChange={(e) => setName(e.target.value)}
                placeholder="open-code-review"
                value={name}
              />
            </div>
            <div className="space-y-1">
              <label
                className="text-xs font-medium text-muted"
                htmlFor="repo-project-id"
              >
                GitLab Project ID
              </label>
              <Input
                id="repo-project-id"
                onChange={(e) => setProjectId(e.target.value)}
                placeholder="1024"
                value={projectId}
              />
            </div>
            <div className="space-y-1">
              <label
                className="text-xs font-medium text-muted"
                htmlFor="repo-gitlab-url"
              >
                GitLab 实例地址
              </label>
              <Input
                id="repo-gitlab-url"
                onChange={(e) => setGitlabUrl(e.target.value)}
                placeholder="https://gitlab.example.com"
                value={gitlabUrl}
              />
            </div>
            <div className="space-y-1">
              <label
                className="text-xs font-medium text-muted"
                htmlFor="repo-remote-url"
              >
                Git 远端地址
              </label>
              <Input
                id="repo-remote-url"
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder="https://gitlab.example.com/group/repo.git"
                value={remoteUrl}
              />
            </div>
            <div className="space-y-1">
              <label
                className="text-xs font-medium text-muted"
                htmlFor="repo-branch"
              >
                默认目标分支
              </label>
              <Input
                id="repo-branch"
                onChange={(e) => setTargetBranch(e.target.value)}
                value={targetBranch}
              />
            </div>
            <div className="flex items-end justify-end">
              <Button disabled={mutation.isPending} type="submit">
                提交接入
              </Button>
            </div>
          </form>
        </CardContent>
      ) : null}
    </Card>
  );
}
