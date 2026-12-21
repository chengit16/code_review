/** @description GitLab 按时间补审请求；所有外部查询均由 Worker 执行。 */

import { apiRequest } from "./client";

/** 最近一次补审申请的持久化状态，不代表其中 MR 已完成评审。 */
export interface MrBackfill {
  id: number;
  repository_id: number;
  repository_name: string;
  since: string;
  until: string;
  status: "queued" | "running" | "done" | "failed";
  scanned: number;
  enqueued: number;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

/** 读取近期按时间补审申请及 Worker 扫描进度。 */
export function listMrBackfills(token: string, signal?: AbortSignal) {
  return apiRequest<MrBackfill[]>(token, "/api/mr-backfills", { signal });
}

/** 仅创建补审申请；具体 GitLab 分页和 MR 入队由 Worker 完成。 */
export function enqueueMrBackfill(
  token: string,
  repositoryId: number,
  since: string,
  until: string,
) {
  return apiRequest<{ id: number }>(token, `/api/repositories/${repositoryId}/mrs/backfill`, {
    method: "POST",
    body: JSON.stringify({ since, until }),
  });
}
