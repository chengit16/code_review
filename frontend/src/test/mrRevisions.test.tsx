/** @description 验证同 MR 历史版本默认折叠、勾选历史开关展开以及详情页版本切换条渲染。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

const OLD_JOB = {
  ...LATEST_JOB,
  id: 1148,
  event_id: 1228,
  superseded: 1,
  commit_sha: "aaa1111111111111111111111111111111111111",
  created_at: "2026-12-10 07:08:00",
  finished_at: "2026-12-10 07:10:00",
  finding_count: 1,
  gate_decision: "superseded",
};

describe("同 MR 历史评审版本折叠与切换", () => {
  it("任务列表展示共 2 版徽标，勾选显示历史版本后传入 include_superseded=true 并展示已替代记录", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("/api/task-search")) {
        const includeHistory = url.includes("include_superseded=true");
        const items = includeHistory ? [LATEST_JOB, OLD_JOB] : [LATEST_JOB];
        return new Response(JSON.stringify({
          items,
          total: items.length,
          page: 1,
          page_size: 25,
          status_counts: { total: items.length, complete: items.length },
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

    expect(await screen.findByText("共 2 版")).toBeInTheDocument();
    expect(screen.queryByText("#1148")).not.toBeInTheDocument();

    const user = userEvent.setup();
    const toggle = screen.getByRole("checkbox", { name: "显示历史版本" });
    await user.click(toggle);

    expect(await screen.findByText("已替代")).toBeInTheDocument();
    await waitFor(() => {
      expect(requestedUrls.some((url) => url.includes("include_superseded=true"))).toBe(true);
    });
  });

  it("任务详情页展示同 MR 评审版本切换条，标注最新与已替代并高亮当前版本", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/jobs/1150")) {
        return new Response(JSON.stringify({
          ...LATEST_JOB,
          feedback: {},
          issue_ids: {},
          issue_statuses: {},
          result: { comments: [] },
          mr_revisions: [
            {
              id: 1150,
              commit_sha: LATEST_JOB.commit_sha,
              status: "complete",
              superseded: 0,
              created_at: LATEST_JOB.created_at,
              finished_at: LATEST_JOB.finished_at,
              finding_count: 0,
              gate_decision: "pass",
            },
            {
              id: 1148,
              commit_sha: OLD_JOB.commit_sha,
              status: "complete",
              superseded: 1,
              created_at: OLD_JOB.created_at,
              finished_at: OLD_JOB.finished_at,
              finding_count: 1,
              gate_decision: "superseded",
            },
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
              <Route path="/jobs/:id" element={<JobDetailPage token="" canEdit={false} canOperate={false} canFeedback={false} />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </DesignProvider>,
    );

    expect(await screen.findByText("同 MR 评审版本 · !7175（共 2 版）")).toBeInTheDocument();
    const currentLink = screen.getByRole("link", { name: /#1150/ });
    expect(currentLink).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /#1148/ })).toHaveAttribute("href", "/jobs/1148");
    expect(screen.getByText("最新")).toBeInTheDocument();
    expect(screen.getByText("已替代")).toBeInTheDocument();
    expect(screen.getByText("1 条发现")).toBeInTheDocument();
  });
});
