/** @description 验证左侧主导航精简项、子路由归属高亮、折叠持久化、真实 Worker 状态灯与告警红点。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DesignProvider } from "../app/DesignProvider";
import { isNavItemActive, Workspace } from "../app/App";

function renderWorkspace(options: {
  path?: string;
  role?: "admin" | "reader";
  authMode?: "dev" | "admin" | "users";
  worker?: "running" | "stopped";
  alertsResponse?: { states?: { active?: number | boolean }[]; deliveries?: { status?: string }[] };
} = {}) {
  const {
    path = "/",
    role = "admin",
    authMode = "dev",
    worker = "running",
    alertsResponse = { states: [], deliveries: [] },
  } = options;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/alerts")) {
      return new Response(JSON.stringify(alertsResponse), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/api/repositories")) {
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <DesignProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Workspace token="" role={role} username="chendong" authMode={authMode} worker={worker} onLogout={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    </DesignProvider>,
  );
}

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("左侧主导航改造", () => {
  it("独立评审规则与自建 Agent 一级入口并按分割线区隔日常与管理菜单", () => {
    renderWorkspace();
    const nav = screen.getByRole("navigation", { name: "主导航" });
    const links = within(nav).getAllByRole("link").map((item) => item.getAttribute("aria-label"));
    expect(links).toEqual(["项目总览", "评审任务", "优化反馈", "项目配置", "评审规则", "自建 Agent", "运行监控", "操作日志", "系统设置"]);
    expect(within(nav).queryByRole("link", { name: "评审发现" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("separator")).toBeInTheDocument();
  });

  it("子路由正确归属到父级导航高亮", () => {
    expect(isNavItemActive("/jobs", "/findings")).toBe(false);
    expect(isNavItemActive("/jobs", "/issues")).toBe(false);
    expect(isNavItemActive("/jobs", "/premerge")).toBe(true);
    expect(isNavItemActive("/jobs", "/jobs/1062")).toBe(true);
    expect(isNavItemActive("/operations", "/events")).toBe(false);
    expect(isNavItemActive("/jobs", "/events")).toBe(false);
    expect(isNavItemActive("/operations", "/config-history")).toBe(true);
    expect(isNavItemActive("/repositories", "/onboarding")).toBe(true);
    expect(isNavItemActive("/review-rules", "/review-rules")).toBe(true);
    expect(isNavItemActive("/agent", "/agent")).toBe(true);
    expect(isNavItemActive("/settings", "/users")).toBe(true);
    expect(isNavItemActive("/", "/jobs/1062")).toBe(false);

    renderWorkspace({ path: "/jobs/1062" });
    const jobsLink = screen.getByRole("link", { name: "评审任务" });
    expect(jobsLink).toHaveAttribute("aria-current", "page");
  });

  it("旧版设置页规则与自建 Agent 链接自动跳转到独立页面，系统设置仅保留 3 项", async () => {
    const first = renderWorkspace({ path: "/settings?tab=rules&repository=3" });
    await waitFor(() => expect(screen.getByRole("link", { name: "评审规则" })).toHaveAttribute("aria-current", "page"));
    first.unmount();

    const second = renderWorkspace({ path: "/settings?tab=agent&agent_section=skills" });
    await waitFor(() => expect(screen.getByRole("link", { name: "自建 Agent" })).toHaveAttribute("aria-current", "page"));
    second.unmount();

    const third = renderWorkspace({ path: "/users" });
    await waitFor(() => expect(screen.getByRole("link", { name: "系统设置" })).toHaveAttribute("aria-current", "page"));
    third.unmount();

    renderWorkspace({ path: "/settings" });
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["评审模型", "飞书通知", "优化反馈联动", "访问权限"]);
  });

  it("支持桌面端收起与展开侧边栏并持久化状态", async () => {
    renderWorkspace();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "收起侧边栏" }));
    expect(window.localStorage.getItem("ocr.sidebar.collapsed")).toBe("1");
    expect(screen.getByRole("button", { name: "展开侧边栏" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "展开侧边栏" }));
    expect(window.localStorage.getItem("ocr.sidebar.collapsed")).toBe("0");
  });

  it("dev 模式隐藏无效退出按钮，非 dev 模式保留退出按钮", () => {
    const first = renderWorkspace({ authMode: "dev" });
    expect(screen.queryByRole("button", { name: "退出管理台" })).not.toBeInTheDocument();
    first.unmount();

    renderWorkspace({ authMode: "users" });
    expect(screen.getByRole("button", { name: "退出管理台" })).toBeVisible();
  });

  it("Worker 异常或存在活跃告警时在运行监控展示红点提示，正常时不展示", async () => {
    const healthy = renderWorkspace({ worker: "running", alertsResponse: { states: [{ active: 0 }], deliveries: [{ status: "sent" }] } });
    expect(screen.getByRole("img", { name: "Worker 运行中" })).toBeVisible();
    expect(screen.queryByLabelText("Worker 未运行")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("存在活跃告警或告警发送失败")).not.toBeInTheDocument();
    healthy.unmount();

    const stopped = renderWorkspace({ worker: "stopped" });
    expect(screen.getAllByLabelText("Worker 未运行").length).toBeGreaterThanOrEqual(2);
    stopped.unmount();

    renderWorkspace({ worker: "running", alertsResponse: { states: [{ active: 1 }], deliveries: [] } });
    expect(await screen.findByLabelText("存在活跃告警或告警发送失败")).toBeVisible();
  });
});
