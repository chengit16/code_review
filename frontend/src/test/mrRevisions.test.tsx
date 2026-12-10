/** @description 验证任务列表仅正常展示最新版本（无历史版本开关与版次徽标），详情页不展示版本切换条与 GitLab 行内评论。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DesignProvider } from "../app/DesignProvider";
import { JobDetailPage } from "../pages/JobDetailPage";
import { JobsPage } from "../pages/JobsPage";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const LATEST_JOB = {
  id: 1150,
  repository_id: 3,
  repository_name: "digitizing_web",
  event_id: 1230,
  mr_iid: 7175,
  source: "premerge",
  mr_state: "opened",
  superseded: 0,
  mr_revision_count: 2,
  target_branch: "test",
  commit_sha: "bbb2222222222222222222222222222222222222",
  commit_author: "chendong",
  ordinal: 1,
  status: "complete",
  error: null,
  attempts: 1,
  created_at: "2026-12-10 07:23:00",
  finished_at: "2026-12-10 07:24:00",
  finding_count: 0,
  gate_decision: "pass",
};

describe("精简同 MR 最新版本展示与隐藏行内评论", () => {
  it("任务列表正常展示最新一版，不展示共 N 版徽标与显示历史版本勾选框", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/task-search")) {
        return new Response(JSON.stringify({
          items: [LATEST_JOB],
          total: 1,
          page: 1,
          page_size: 25,
          status_counts: { total: 1, complete: 1 },
          feedback_counts: { pending: 0, handled: 0 },
          gate_blocked_count: 0,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <DesignProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/jobs"]}>
            <Routes>
              <Route path="/jobs" element={<JobsPage token="" canEdit={false} canDelete={false} />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </DesignProvider>,
    );

    expect(await screen.findByText(/digitizing_web/)).toBeInTheDocument();
    expect(screen.queryByText("共 2 版")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "显示历史版本" })).not.toBeInTheDocument();
  });

  it("任务详情页正常展示当前版本，不展示同 MR 评审版本切换条和 GitLab 行内评论", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/jobs/1150")) {
        return new Response(JSON.stringify({
          ...LATEST_JOB,
          feedback: {},
          issue_ids: {},
          issue_statuses: {},
          result: { comments: [] },
          publications: [{ id: 1, comment_index: 0, attempt_number: 1, status: "failed", attempts: 5, error: "GitLab HTTP 500", discussion_id: null }],
          mr_revisions: [
            { id: 1150, commit_sha: LATEST_JOB.commit_sha, status: "complete", superseded: 0, created_at: LATEST_JOB.created_at, finished_at: LATEST_JOB.finished_at, finding_count: 0, gate_decision: "pass" },
            { id: 1148, commit_sha: "aaa1111111111111111111111111111111111111", status: "complete", superseded: 1, created_at: "2026-12-10 07:08:00", finished_at: "2026-12-10 07:10:00", finding_count: 1, gate_decision: "superseded" },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/neighbors")) {
        return new Response(JSON.stringify({ previous_id: null, next_id: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <DesignProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/jobs/1150"]}>
            <Routes>
              <Route path="/jobs/:id" element={<JobDetailPage token="" canEdit canOperate canFeedback />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </DesignProvider>,
    );

    expect(await screen.findByText(/任务 #1150/)).toBeInTheDocument();
    expect(screen.queryByText(/同 MR 评审版本/)).not.toBeInTheDocument();
    expect(screen.queryByText("GitLab 行内评论")).not.toBeInTheDocument();
  });
});
