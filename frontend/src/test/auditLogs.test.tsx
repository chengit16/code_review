/** @description 验证操作日志独立页面的多条件筛选、中文操作名、角色标签与对象跳转链接。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DesignProvider } from "../app/DesignProvider";
import { AuditLogsPage } from "../pages/AuditLogsPage";

const sampleResponse = {
  items: [
    {
      id: 201,
      actor_id: 2,
      actor_name: "chendong",
      actor_role: "admin",
      client_ip: "10.8.0.12",
      summary: "强制放行任务 #1077（原因：紧急发布已线下确认）",
      action: "gitlab_gate_override",
      action_label: "强制放行门禁",
      category: "gate",
      category_label: "门禁操作",
      object_type: "review_job",
      object_type_label: "评审任务",
      object_id: 1077,
      target_path: "/jobs/1077",
      outcome: "success",
      created_at: "2026-12-09 09:30:00",
    },
    {
      id: 200,
      actor_id: null,
      actor_name: "ghost_user",
      actor_role: "",
      client_ip: "10.8.0.99",
      summary: "企业 LDAP 登录失败（用户名或密码无效）",
      action: "POST /api/auth/login",
      action_label: "登录系统",
      category: "auth",
      category_label: "登录认证",
      object_type: "auth",
      object_type_label: "",
      object_id: null,
      target_path: null,
      outcome: "http_401",
      created_at: "2026-12-09 09:20:00",
    },
    {
      id: 199,
      actor_id: 2,
      actor_name: "chendong",
      actor_role: "",
      client_ip: "",
      summary: "",
      action: "PUT /api/jobs/{job_id}/finding-feedback/{finding_id}",
      action_label: "提交发现反馈",
      category: "feedback",
      category_label: "评审反馈",
      object_type: "review_job",
      object_type_label: "评审任务",
      object_id: 1091,
      target_path: "/jobs/1091",
      outcome: "http_409",
      created_at: "2026-12-09 09:10:00",
    },
  ],
  total: 3,
  page: 1,
  page_size: 25,
  actors: ["chendong", "ghost_user"],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("操作日志页面", () => {
  it("渲染中文动作、角色、来源 IP、摘要与可点击任务链接，并支持关键词筛选", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify(sampleResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <DesignProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/audit-logs"]}>
            <AuditLogsPage token="session:test" />
          </MemoryRouter>
        </QueryClientProvider>
      </DesignProvider>,
    );

    expect(await screen.findByText("强制放行门禁")).toBeInTheDocument();
    expect(screen.getAllByText("chendong").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("10.8.0.12")).toBeInTheDocument();
    expect(screen.getByText("强制放行任务 #1077（原因：紧急发布已线下确认）")).toBeInTheDocument();
    const jobLink = screen.getByRole("link", { name: "评审任务 #1077" });
    expect(jobLink).toHaveAttribute("href", "/jobs/1077");
    expect(screen.getByText("认证失败")).toBeInTheDocument();
    expect(screen.getByText("状态冲突")).toBeInTheDocument();
    expect(screen.getByText("共 3 条")).toBeInTheDocument();

    const user = userEvent.setup();
    const searchInput = screen.getByRole("searchbox", { name: "搜索操作日志" });
    await user.type(searchInput, "放行{Enter}");
    await waitFor(() => {
      expect(requestedUrls.some((url) => url.includes("q=%E6%94%BE%E8%A1%8C"))).toBe(true);
    });
  });
});
