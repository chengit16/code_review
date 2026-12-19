'use client';

import { Copy, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { legacyFetchNoStoreJson } from '@/lib/legacy-api';

export function RepositoryAccessToken({
  repositoryId,
}: {
  repositoryId: number;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function handleToken(action: 'copy' | 'show') {
    setNotice('');
    setError('');
    setIsPending(true);
    try {
      let value = token;
      if (value === null) {
        const response = await legacyFetchNoStoreJson<{
          webhook_token?: string;
        }>(`/api/repositories/${repositoryId}/webhook-token`);
        value = response.webhook_token ?? null;
      }
      if (!value) throw new Error('仓库未配置 Webhook Token');
      if (action === 'show') {
        setToken(value);
      } else {
        try {
          await navigator.clipboard.writeText(value);
          setNotice('已复制');
        } catch {
          throw new Error('复制失败，请查看令牌后手动复制');
        }
      }
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : '读取 Webhook Token 失败',
      );
    } finally {
      setIsPending(false);
    }
  }

  const visibilityLabel =
    token === null ? '查看 Webhook Token' : '隐藏 Webhook Token';

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        {token === null ? (
          <span aria-hidden="true" className="min-w-16 text-muted">
            ••••••••
          </span>
        ) : (
          <Input
            aria-label="Webhook Token"
            className="min-w-0 font-mono"
            onFocus={(event) => event.currentTarget.select()}
            readOnly
            value={token}
          />
        )}
        <Button
          aria-label={visibilityLabel}
          disabled={isPending}
          onClick={() => {
            if (token === null) void handleToken('show');
            else setToken(null);
          }}
          size="sm"
          title={visibilityLabel}
          type="button"
          variant="outline"
        >
          {token === null ? (
            <Eye className="size-4" />
          ) : (
            <EyeOff className="size-4" />
          )}
        </Button>
        <Button
          aria-label="复制 Webhook Token"
          disabled={isPending}
          onClick={() => void handleToken('copy')}
          size="sm"
          title="复制 Webhook Token"
          type="button"
          variant="outline"
        >
          <Copy className="size-4" />
        </Button>
      </div>
      {isPending || notice ? (
        <p role="status">{isPending ? '读取中…' : notice}</p>
      ) : null}
      {error ? (
        <p className="text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
