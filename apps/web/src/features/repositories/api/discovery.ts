import { legacyApiClient } from '@/lib/legacy-api';
import {
  cancelApiRepositoryDiscoveriesDiscoveryIdDelete,
  cancelApiRepositoryQuerySessionsSessionIdDelete,
  createApiRepositoryQuerySessionsPost,
  type QueryInput,
  readApiRepositoryDiscoveriesDiscoveryIdGet,
} from '@/lib/legacy-api-client';
import {
  repositoryDiscoveryResultSchema,
  repositoryDiscoverySessionSchema,
} from '../schema';

export async function createRepositoryDiscovery(body: QueryInput) {
  const { data, error } = await createApiRepositoryQuerySessionsPost({
    client: legacyApiClient,
    body,
  });
  if (error !== undefined) throw error;
  return repositoryDiscoverySessionSchema.parse(data);
}

export function cancelRepositoryDiscovery(sessionId: string) {
  return cancelApiRepositoryQuerySessionsSessionIdDelete({
    client: legacyApiClient,
    path: { session_id: sessionId },
  });
}

export async function waitForRepositoryDiscovery(
  id: number,
  signal: AbortSignal,
) {
  const path = { discovery_id: id };
  try {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      signal.throwIfAborted();
      const { data, error } = await readApiRepositoryDiscoveriesDiscoveryIdGet({
        client: legacyApiClient,
        path,
        signal,
      });
      if (error !== undefined) throw error;
      const result = repositoryDiscoveryResultSchema.parse(data);
      if (result.status === 'passed') return result.result;
      if (result.status === 'failed') {
        throw new Error(result.error ?? '远程读取失败，请重试');
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error('等待 Worker 超时，请确认 Worker 正在运行后重试');
  } catch (error) {
    void cancelApiRepositoryDiscoveriesDiscoveryIdDelete({
      client: legacyApiClient,
      path,
    }).catch(() => undefined);
    throw error;
  }
}
