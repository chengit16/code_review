/** @description 验证服务重启瞬断时工作台不卸载、不误踢登录，仅真实 401 会话过期才退回登录页。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../app/App";
import { DesignProvider } from "../app/DesignProvider";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("管理台断线保活与会话失效区分", () => {
  it("已登录工作台遇到临时 502 不卸载页面，仅 401 时退回登录页", async () => {
    let backendMode: "ok" | "502" | "401" = "ok";
    let loggedIn = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/health")) {
        if (backendMode === "502") return new Response("Bad Gateway", { status: 502 });
        return new Response(
          JSON.stringify({ status: "ok", auth_mode: "users", ldap_enabled: true, worker: "running" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/auth/login")) {
        loggedIn = true;
        return new Response(
          JSON.stringify({ token: "tok-1", user: { id: 1, username: "admin1016", role: "admin" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/auth/me")) {
        if (backendMode === "502") return new Response("Bad Gateway", { status: 502 });
        if (backendMode === "401" || !loggedIn) {
          return new Response(JSON.stringify({ detail: "管理会话无效或已过期" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({ id: 1, username: "admin1016", role: "admin" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    }));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <DesignProvider>
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>
      </DesignProvider>,
    );

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("用户名"), "admin1016");
    await user.type(screen.getByLabelText("密码"), "Password123!");
    await user.click(screen.getByRole("button", { name: "进入管理台" }));

    // 成功进入工作台
    expect(await screen.findByRole("navigation", { name: "主导航" })).toBeInTheDocument();

    // 模拟部署瞬间返回 502：工作台保持挂载，不被踢回登录页，也不切到全屏断连页。
    backendMode = "502";
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["access-health"] });
      await client.invalidateQueries({ queryKey: ["auth-me"] });
    });
    await waitFor(() => {
      expect(screen.getByText("服务重连中…")).toBeInTheDocument();
    });
    expect(screen.getByRole("navigation", { name: "主导航" })).toBeInTheDocument();
    expect(screen.queryByText("无法连接管理服务")).not.toBeInTheDocument();

    // 模拟真实 401 会话过期：必须退回登录页。
    backendMode = "401";
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["access-health"] });
      await client.invalidateQueries({ queryKey: ["auth-me"] });
    });
    expect(await screen.findByRole("button", { name: "进入管理台" })).toBeInTheDocument();
  });

  it("浏览器已持有有效 HttpOnly 会话 Cookie 时，改 URL 或刷新直接进入工作台无需重登", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/health")) {
        return new Response(
          JSON.stringify({ status: "ok", auth_mode: "users", ldap_enabled: true, worker: "running" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/auth/me")) {
        return new Response(
          JSON.stringify({ id: 1, username: "admin1016", role: "admin" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    }));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <DesignProvider>
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>
      </DesignProvider>,
    );

    expect(await screen.findByRole("navigation", { name: "主导航" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "进入管理台" })).not.toBeInTheDocument();
  });
});
