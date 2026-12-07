/** @description 保护任务详情页 MR 合并门禁展示、管理员强制放行校验与只读隔离。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import type { ReviewJobDetail } from "../api/types";
import { GitLabGatePanel } from "../pages/GitLabGatePanel";

function sampleJob(overrides: Partial<ReviewJobDetail> = {}): ReviewJobDetail {
  return {
    id: 12,
    event_id: 1,
    ordinal: 0,
    repository_id: 1,
    repository_name: "demo",
    mr_iid: 19,
    commit_sha: "1".repeat(40),
    source: "premerge",
    status: "complete",
    attempts: 1,
    created_at: "2026-12-07T12:00:00Z",
    finished_at: "2026-12-07T12:01:00Z",
    error: null,
    superseded: 0,
    result: { comments: [] },
    result_path: null,
    notification_min_severity: "medium",
    feedback: {},
    issue_ids: {},
    attempt_history: [],
    delivery: null,
    gitlab_gate: {
      job_id: 12,
      repository_id: 1,
      mr_iid: 19,
      head_sha: "1".repeat(40),
      attempt_number: 1,
      decision: "blocked_findings",
      base_decision: "blocked_findings",
      block_severities: ["critical", "high", "medium"],
      blocking_counts: { high: 1 },
      total_findings: 1,
      desired_state: "failed",
      desired_description: "阻断合并：发现 1 高危，请修复后重试或联系管理员放行",
      desired_revision: 3,
      synced_revision: 3,
      synced_state: "failed",
      pipeline_id: 888,
      sync_status: "synced",
      sync_attempts: 1,
      sync_error: null,
      synced_at: "2026-12-07T12:01:05Z",
      summary_enabled: true,
      summary_note_id: 501,
      summary_sync_status: "synced",
      summary_attempts: 1,
      summary_error: null,
      summary_synced_at: "2026-12-07T12:01:06Z",
      override_by: null,
      override_reason: null,
      override_at: null,
      updated_at: "2026-12-07T12:01:06Z",
    },
    ...overrides,
  };
}

it("阻断态支持管理员填写原因强制放行，只读用户隐藏放行操作", async () => {
  const requests: Array<{ url: string; body: string | null }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    requests.push({ url: String(url), body: options?.body ? String(options.body) : null });
    return new Response(JSON.stringify({ ...sampleJob().gitlab_gate, decision: "overridden" }));
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <GitLabGatePanel token="tok" job={sampleJob()} canEdit={false} />
    </QueryClientProvider>,
  );
  expect(screen.getByText("阻断合并")).toBeVisible();
  expect(screen.getByText("Pipeline #888")).toBeVisible();
  expect(screen.queryByRole("button", { name: "强制放行当前提交" })).not.toBeInTheDocument();

  rerender(
    <QueryClientProvider client={client}>
      <GitLabGatePanel token="tok" job={sampleJob()} canEdit />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "强制放行当前提交" }));
  const confirm = screen.getByRole("button", { name: "确认放行" });
  expect(confirm).toBeDisabled();
  await user.type(screen.getByRole("textbox", { name: "放行原因" }), "误报确认，已人工复核");
  expect(confirm).toBeEnabled();
  await user.click(confirm);
  await waitFor(() =>
    expect(requests).toEqual([
      {
        url: "/api/jobs/12/gitlab-gate/override",
        body: JSON.stringify({ reason: "误报确认，已人工复核" }),
      },
    ]),
  );
});
