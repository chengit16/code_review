/** @description 验证任务详情处理完阻断门禁项或强制放行后弹出确认框，点击确定新开页跳转 GitLab MR。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DesignProvider } from "../app/DesignProvider";
import { JobDetailPage } from "../pages/JobDetailPage";

const MR_URL = "https://gitlab.example.com/team/digitizing_web/-/merge_requests/7166";

function makeJob(decision: "blocked_findings" | "pass" | "overridden") {
  return {
    id: 1132,
    repository_id: 3,
    repository_name: "digitizing_web",
    event_id: 1200,
    mr_iid: 7166,
    mr_url: MR_URL,
    mr_state: "opened",
    source: "premerge",
    superseded: 0,
    target_branch: "test",
    commit_sha: "1111111111111111111111111111111111111111",
    status: "complete",
    attempts: 1,
    created_at: "2026-12-10 03:20:00",
    finished_at: "2026-12-10 03:25:00",
    feedback: {},
    issue_ids: {},
    issue_statuses: {},
    result: {
      summary: "发现 1 条中危问题",
      comments: [
        {
          path: "src/app.ts",
          start_line: 10,
          severity: "medium",
          category: "bug",
          content: "空指针风险",
        },
      ],
    },
    gitlab_gate: {
      job_id: 1132,
      repository_id: 3,
      mr_iid: 7166,
      head_sha: "1111111111111111111111111111111111111111",
      decision,
      base_decision: "blocked_findings",
      block_severities: ["critical", "high", "medium"],
      desired_state: decision === "blocked_findings" ? "failed" : "success",
      desired_description: decision === "blocked_findings" ? "发现 1 条中危阻断" : "全部阻断项已确认放行",
      sync_status: "pending",
      summary_sync_status: "synced",
      updated_at: "2026-12-10 03:25:00",
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("门禁放行后弹窗跳转 GitLab 合并页", () => {
  it("反馈完最后一条阻断发现触发门禁放行后弹窗，点击确定新开标签页跳转 MR", async () => {
    let gateDecision: "blocked_findings" | "pass" = "blocked_findings";
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/finding-feedback/") && init?.method === "PUT") {
        gateDecision = "pass";
        return new Response(JSON.stringify({ verdict: "ignored" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/jobs/1132")) {
        return new Response(JSON.stringify(makeJob(gateDecision)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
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
          <MemoryRouter initialEntries={["/jobs/1132"]}>
            <Routes>
              <Route path="/jobs/:id" element={<JobDetailPage token="" canEdit canOperate canFeedback />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </DesignProvider>,
    );

    const user = userEvent.setup();
    const ignoreButton = await screen.findByRole("button", { name: "暂不处理" });
    await user.click(ignoreButton);

    expect(await screen.findByText("MR 门禁已放行")).toBeInTheDocument();
    const confirmBtn = screen.getByRole("button", { name: "前往 GitLab 合并" });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(MR_URL, "_blank", "noopener,noreferrer");
    });
  });

  it("管理员强制放行成功后弹窗，点击确定新开标签页跳转 MR", async () => {
    let gateDecision: "blocked_findings" | "overridden" = "blocked_findings";
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/gitlab-gate/override") && init?.method === "POST") {
        gateDecision = "overridden";
        return new Response(JSON.stringify(makeJob("overridden").gitlab_gate), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/jobs/1132")) {
        return new Response(JSON.stringify(makeJob(gateDecision)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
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
          <MemoryRouter initialEntries={["/jobs/1132"]}>
            <Routes>
              <Route path="/jobs/:id" element={<JobDetailPage token="" canEdit canOperate canFeedback />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </DesignProvider>,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "强制放行当前提交" }));
    await user.type(await screen.findByLabelText("放行原因"), "紧急修复已确认");
    await user.click(screen.getByRole("button", { name: "确认放行" }));

    expect(await screen.findByText("已强制放行 MR 门禁")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "前往 GitLab 合并" }));

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(MR_URL, "_blank", "noopener,noreferrer");
    });
  });
});
