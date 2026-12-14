/** @description 验证「优化反馈」列表展示、提单弹窗与管理员/普通用户操作权限边界。 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DesignProvider } from "../app/DesignProvider";
import { FeedbackPage } from "../pages/feedback/FeedbackPage";

const sampleList = {
  items: [
    {
      id: 105,
      target_scope: "platform",
      repository_id: null,
      repository_name: null,
      priority: "P1",
      kind: "bug",
      module: "评审发现",
      title: "筛选已忽略后分页丢失条件",
      description: "复现路径说明",
      status: "pending_review",
      progress_summary: "等待管理员审核",
      reporter_id: 2,
      reporter_name: "linyu",
      reviewer_name: null,
      review_note: null,
      analysis_result: null,
      gitlab_issue_iid: null,
      gitlab_issue_url: null,
      gitlab_branch_name: null,
      gitlab_branch_url: null,
      gitlab_mr_iid: null,
      gitlab_mr_url: null,
      revision: 1,
      attachment_count: 1,
      latest_run: null,
      created_at: "2026-12-13 13:40:00",
      updated_at: "2026-12-13 13:40:00",
      resolved_at: null,
    },
    {
      id: 102,
      target_scope: "repository",
      repository_id: 9,
      repository_name: "billing-service",
      priority: "P0",
      kind: "optimization",
      module: "项目配置",
      title: "多分支规则缓存即时刷新",
      description: "详情描述",
      status: "verifying",
      progress_summary: "AI 已提分支与 Draft MR，等待回归验证",
      reporter_id: 3,
      reporter_name: "wangmin",
      reviewer_name: "chendong",
      review_note: "同意",
      analysis_result: {
        root_cause: "本地缓存未按版本失效",
        affected_files: ["backend/ocr_manager/repository_branches.py"],
        solution_steps: ["写入递增 revision"],
        test_points: ["新增分支规则立即生效"],
      },
      gitlab_issue_iid: 409,
      gitlab_issue_url: "https://gitlab.example.test/team/ocr/-/issues/409",
      gitlab_branch_name: "fix/feedback-102-cache",
      gitlab_branch_url: "https://gitlab.example.test/team/ocr/-/tree/fix/feedback-102-cache",
      gitlab_mr_iid: 88,
      gitlab_mr_url: "https://gitlab.example.test/team/ocr/-/merge_requests/88",
      revision: 4,
      attachment_count: 0,
      latest_run: {
        id: 7,
        issue_id: 102,
        status: "succeeded",
        analysis_stage: "done",
        issue_stage: "done",
        branch_stage: "done",
        draft_code_stage: "done",
        mr_stage: "done",
        worker_id: "worker-pg-01",
        model_profile_id: 1,
        commit_sha: "abc12345",
        applied_files: ["docs/feedback/issue-102.md"],
        error_message: null,
        triggered_by: "chendong",
        created_at: "2026-12-13 10:00:00",
        started_at: "2026-12-13 10:00:05",
        finished_at: "2026-12-13 10:01:00",
        updated_at: "2026-12-13 10:01:00",
      },
      created_at: "2026-12-12 09:00:00",
      updated_at: "2026-12-13 10:01:00",
      resolved_at: null,
    },
  ],
  total: 2,
  page: 1,
  page_size: 20,
  status_counts: {
    all: 2,
    pending_review: 1,
    analyzing: 0,
    developing: 0,
    verifying: 1,
    resolved: 0,
    rejected: 0,
  },
};

function renderPage(canAdmin: boolean, initialPath = "/feedback") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <DesignProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialPath]}>
          <FeedbackPage token="session:test" canAdmin={canAdmin} />
        </MemoryRouter>
      </QueryClientProvider>
    </DesignProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("优化反馈页面", () => {
  it("渲染优先级 P0-P3、待验证状态、GitLab 联动链接并区分管理员与普通用户审核按钮", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/feedback/targets")) {
        return new Response(
          JSON.stringify([{ id: 9, name: "billing-service", target_branch: "main" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/feedback/105")) {
        return new Response(
          JSON.stringify({ ...sampleList.items[0], attachments: [], events: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(sampleList), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));

    const adminView = renderPage(true);
    expect(await screen.findByText("筛选已忽略后分页丢失条件")).toBeInTheDocument();
    expect(screen.getByText("平台本身")).toBeInTheDocument();
    expect(screen.getByText("billing-service")).toBeInTheDocument();
    expect(screen.getByText("GitLab #409")).toBeInTheDocument();
    expect(screen.getByText("MR !88")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "去审核" })).toBeInTheDocument();
    adminView.unmount();

    renderPage(false);
    expect(await screen.findByText("筛选已忽略后分页丢失条件")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "去审核" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "提交反馈" })).toBeInTheDocument();
  });

  it("支持打开提交反馈弹窗并提交新议题", async () => {
    const postedBodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/feedback/targets")) {
        return new Response(
          JSON.stringify([{ id: 9, name: "billing-service", target_branch: "main" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (init?.method === "POST" && url.endsWith("/api/feedback")) {
        postedBodies.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({
            ...sampleList.items[0],
            id: 106,
            title: "支持批量导出",
            attachments: [],
            events: [],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/feedback/106")) {
        return new Response(
          JSON.stringify({
            ...sampleList.items[0],
            id: 106,
            title: "支持批量导出",
            attachments: [],
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(sampleList), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));

    renderPage(false);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "提交反馈" }));
    await user.type(screen.getByLabelText("标题"), "支持批量导出");
    await user.type(screen.getByLabelText("详细描述"), "希望能导出全部评审发现");
    const submitButtons = screen.getAllByRole("button", { name: "提交反馈" });
    await user.click(submitButtons[submitButtons.length - 1]);

    await waitFor(() => expect(postedBodies).toHaveLength(1));
    expect(postedBodies[0]).toMatchObject({
      target_scope: "platform",
      repository_id: null,
      priority: "P2",
      kind: "optimization",
      module: "评审任务",
      title: "支持批量导出",
    });
  });

  it("当关闭业务项目开关（targets 为空）时，提单弹窗和列表工具栏隐藏目标项目选择", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/feedback/targets")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(sampleList), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));

    renderPage(false);
    const user = userEvent.setup();
    expect(await screen.findByText("筛选已忽略后分页丢失条件")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "目标项目" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "提交反馈" }));
    expect(screen.queryByLabelText("目标项目")).not.toBeInTheDocument();
  });
});
