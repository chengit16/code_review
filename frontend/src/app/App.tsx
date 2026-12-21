/** @description 管理台路由、会话与主导航；凭据只保留在内存中。 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Bot, GitPullRequest, History, LayoutDashboard, LogOut, Menu, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, RefreshCw, ScrollText, Settings2, ShieldCheck, Wrench, X } from "lucide-react";
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createBrowserRouter, Link, Navigate, Route, RouterProvider, Routes, useLocation } from "react-router-dom";

import "../styles/usability.css";

import { AccessScreen } from "./AccessScreen";
import { OverviewPage } from "../pages/OverviewPage";
import { ApiError, apiRequest } from "../api/client";
import type { Health } from "../api/types";
import { PageErrorBoundary } from "../ui/PageErrorBoundary";

// 较重的配置和详情按路由加载，避免首页一次下载全部表单与历史报告代码。
const AgentCapabilitySettings = lazy(() => import("../pages/agentCapabilities/AgentCapabilitySettings").then((module) => ({ default: module.AgentCapabilitySettings })));
const AuditLogsPage = lazy(() => import("../pages/AuditLogsPage").then((module) => ({ default: module.AuditLogsPage })));
const ConfigHistoryPage = lazy(() => import("../pages/ConfigHistoryPage").then((module) => ({ default: module.ConfigHistoryPage })));
const EventCenterPage = lazy(() => import("../pages/EventCenterPage").then((module) => ({ default: module.EventCenterPage })));
const FeedbackPage = lazy(() => import("../pages/feedback/FeedbackPage").then((module) => ({ default: module.FeedbackPage })));
const JobDetailPage = lazy(() => import("../pages/JobDetailPage").then((module) => ({ default: module.JobDetailPage })));
const JobsPage = lazy(() => import("../pages/JobsPage").then((module) => ({ default: module.JobsPage })));
const OperationsPage = lazy(() => import("../pages/OperationsPage").then((module) => ({ default: module.OperationsPage })));
const OnboardingPage = lazy(() => import("../pages/OnboardingPage").then((module) => ({ default: module.OnboardingPage })));
const PremergePage = lazy(() => import("../pages/PremergePage").then((module) => ({ default: module.PremergePage })));
const RepositoriesPage = lazy(() => import("../pages/RepositoriesPage").then((module) => ({ default: module.RepositoriesPage })));
const ReviewFindingsPage = lazy(() => import("../pages/ReviewFindingsPage").then((module) => ({ default: module.ReviewFindingsPage })));
const ReviewIssuesPage = lazy(() => import("../pages/ReviewIssuesPage").then((module) => ({ default: module.ReviewIssuesPage })));
const ReviewRulesPage = lazy(() => import("../pages/ReviewRulesPage").then((module) => ({ default: module.ReviewRulesPage })));
const SystemSettingsPage = lazy(() => import("../pages/SystemSettingsPage").then((module) => ({ default: module.SystemSettingsPage })));

interface WorkspaceContextValue {
  token: string;
  role: "admin" | "reviewer" | "reader";
  username: string;
  authMode: Health["auth_mode"];
  worker: Health["worker"];
  reconnecting?: boolean;
  onLogout: () => void;
}

const WorkspaceSession = createContext<WorkspaceContextValue>({
  token: "", role: "reader", username: "", authMode: "dev", worker: "running", reconnecting: false, onLogout: () => {},
});

function isUnauthorizedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

function WorkspaceRoute() {
  return <Workspace {...useContext(WorkspaceSession)} />;
}

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  adminOnly?: boolean;
}

const primaryLinks: NavItem[] = [
  { to: "/", label: "项目总览", icon: LayoutDashboard, end: true },
  { to: "/jobs", label: "评审任务", icon: Activity },
  { to: "/feedback", label: "优化反馈", icon: MessageSquarePlus },
];

const managementLinks: NavItem[] = [
  { to: "/repositories", label: "项目配置", icon: GitPullRequest, adminOnly: true },
  { to: "/review-rules", label: "评审规则", icon: ScrollText, adminOnly: true },
  { to: "/agent", label: "自建 Agent", icon: Bot, adminOnly: true },
  { to: "/operations", label: "运行监控", icon: Wrench, adminOnly: true },
  { to: "/audit-logs", label: "操作日志", icon: History, adminOnly: true },
  { to: "/settings", label: "系统设置", icon: Settings2, adminOnly: true },
];

const SIDEBAR_COLLAPSE_KEY = "ocr.sidebar.collapsed";

/** 子路由归属映射到主导航项，避免进入详情、发现或事件等关联页时左侧全灭。 */
export function isNavItemActive(to: string, pathname: string): boolean {
  if (to === "/") return pathname === "/";
  if (to === "/jobs") {
    return pathname === "/jobs" || pathname.startsWith("/jobs/")
      || pathname === "/findings" || pathname === "/issues" || pathname === "/events" || pathname === "/premerge";
  }
  if (to === "/repositories") return pathname === "/repositories" || pathname === "/onboarding";
  if (to === "/operations") return pathname === "/operations" || pathname === "/config-history";
  if (to === "/settings") return pathname === "/settings" || pathname === "/users";
  return pathname === to;
}

function readCollapsedPreference(): boolean {
  try { return window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1"; }
  catch { return false; }
}

function Brand({ collapsed = false }: { collapsed?: boolean }) {
  return <div className="brand" title="CR 管理台"><span className="brand-mark"><ShieldCheck size={20} /></span>{!collapsed && <span className="brand-text">CR<strong>管理台</strong></span>}</div>;
}

interface SidebarAlertsSummary {
  states?: { active?: number | boolean }[];
  deliveries?: { status?: string }[];
}

/** 窄屏使用带文字的抽屉导航，桌面端支持图标折叠态与真实运行状态指示。 */
export function Workspace({ token, role, username, authMode, worker, reconnecting = false, onLogout }: WorkspaceContextValue) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsedPreference);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const sidebarClose = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const previousPath = useRef(location.pathname);

  // 仅管理员在后台低频读取告警摘要，用于运行监控菜单极克制异常红点。
  const alerts = useQuery({
    queryKey: ["alerts"],
    enabled: role === "admin",
    queryFn: ({ signal }) => apiRequest<SidebarAlertsSummary>(token, "/api/alerts", { signal }),
    staleTime: 30000,
    refetchInterval: 60000,
    retry: false,
  });

  // 仅管理员在后台低频读取待审核优化反馈计数，用于菜单轻微提醒。
  const feedbackPending = useQuery({
    queryKey: ["feedback-pending-summary"],
    enabled: role === "admin",
    queryFn: ({ signal }) => apiRequest<{ status_counts?: Record<string, number> }>(
      token,
      "/api/feedback?status=pending_review&page=1&page_size=1",
      { signal },
    ),
    staleTime: 30000,
    refetchInterval: 60000,
    retry: false,
  });
  const pendingFeedbackCount = feedbackPending.data?.status_counts?.pending_review ?? 0;
  const feedbackAlertTitle = pendingFeedbackCount > 0 ? `${pendingFeedbackCount} 条待审核反馈` : undefined;

  const workerRunning = worker === "running";
  const hasActiveAlert = Boolean(
    alerts.data?.states?.some((item) => Boolean(item.active))
    || alerts.data?.deliveries?.some((item) => item.status === "failed"),
  );
  const operationsAlertTitle = !workerRunning ? "Worker 未运行" : hasActiveAlert ? "存在活跃告警或告警发送失败" : undefined;

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      try { window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? "1" : "0"); } catch { /* 忽略受限存储环境 */ }
      return next;
    });
  }

  useEffect(() => {
    if (previousPath.current === location.pathname) return;
    previousPath.current = location.pathname;
    setMenuOpen(false);
    document.getElementById("main-content")?.focus();
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const desktop = window.matchMedia("(min-width: 921px)");
    const closeOnDesktop = () => { if (desktop.matches) setMenuOpen(false); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (menuOpen) sidebarClose.current?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const focusable = Array.from(sidebar.current?.querySelectorAll<HTMLElement>("button, a[href]") ?? []).filter((node) => node.getClientRects().length > 0 && !node.matches(":disabled, [tabindex='-1']"));
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButton.current?.focus();
      } else if (event.key === "Tab" && focusable.length > 0) {
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  const showCollapsed = collapsed && !menuOpen;
  const displayUser = username.trim() || (authMode === "dev" ? "本机开发" : "管理员");
  const statusLabel = reconnecting ? "服务重连中…" : workerRunning ? "Worker 运行中" : "Worker 未运行";

  function renderNavItem({ to, label, icon: Icon }: NavItem) {
    const active = isNavItemActive(to, location.pathname);
    const alertTitle = to === "/operations"
      ? operationsAlertTitle
      : to === "/feedback"
        ? feedbackAlertTitle
        : undefined;
    const showAlertDot = Boolean(alertTitle);
    const tooltip = alertTitle ? `${label} · ${alertTitle}` : label;
    return <Link key={to} to={to} title={tooltip} aria-label={label}
      aria-current={active ? "page" : undefined}
      className={`nav-link${active ? " active" : ""}`}>
      <span className="nav-icon-wrap">
        <Icon size={18} aria-hidden="true" />
        {showAlertDot && showCollapsed && <span className="nav-alert-dot is-compact" aria-label={alertTitle} />}
      </span>
      {!showCollapsed && <span className="nav-label">{label}</span>}
      {showAlertDot && !showCollapsed && <span className="nav-alert-dot" aria-label={alertTitle} title={alertTitle} />}
    </Link>;
  }

  return (
    <div className={`app-shell${showCollapsed ? " is-collapsed" : ""}`}>
      <header className="mobile-topbar"><Brand /><button ref={menuButton} className="icon-button" tabIndex={menuOpen ? -1 : 0} type="button" aria-label="打开导航" aria-expanded={menuOpen} aria-controls="sidebar-navigation" onClick={() => setMenuOpen(true)}><Menu size={21} /></button></header>
      {menuOpen && <button className="navigation-backdrop" type="button" tabIndex={-1} aria-label="关闭导航" onClick={() => { setMenuOpen(false); menuButton.current?.focus(); }} />}
        <aside ref={sidebar} id="sidebar-navigation" className={`sidebar${menuOpen ? " is-open" : ""}${showCollapsed ? " is-collapsed" : ""}`}>
          <div className="sidebar-heading">
            <Brand collapsed={showCollapsed} />
            <button type="button" className="icon-button sidebar-collapse-toggle" aria-label={showCollapsed ? "展开侧边栏" : "收起侧边栏"} title={showCollapsed ? "展开侧边栏" : "收起侧边栏"} onClick={toggleCollapsed}>
              {showCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <button ref={sidebarClose} className="icon-button sidebar-close" type="button" aria-label="关闭导航" onClick={() => { setMenuOpen(false); menuButton.current?.focus(); }}><X size={20} /></button>
          </div>
          <nav aria-label="主导航">
            <div className="nav-section">
              {primaryLinks.map(renderNavItem)}
            </div>
            {role === "admin" && <>
              <div className="nav-divider" role="separator" />
              <div className="nav-section">
                {managementLinks.map(renderNavItem)}
              </div>
            </>}
          </nav>
          <div className="sidebar-bottom" title={`${displayUser}${role === "reviewer" ? " · 普通研发" : role === "reader" ? " · 只读" : ""} · ${statusLabel}`}>
            <span className={`connection-dot${workerRunning && !reconnecting ? "" : " is-stopped"}`} role="img" aria-label={statusLabel} />
            {!showCollapsed && <span className="sidebar-user">{reconnecting ? "服务重连中…" : `${displayUser}${role === "reviewer" ? " · 普通研发" : role === "reader" ? " · 只读" : ""}`}</span>}
            {authMode !== "dev" && <button type="button" className="icon-button" onClick={onLogout} aria-label="退出管理台" title="退出管理台"><LogOut size={16} /></button>}
          </div>
        </aside>
        <main id="main-content" className="main-area" tabIndex={-1} inert={menuOpen}>
          <PageErrorBoundary key={location.pathname}><Suspense fallback={<div className="page" role="status">正在加载页面…</div>}><Routes>
            <Route path="/" element={<OverviewPage token={token} canEdit={role === "admin"} />} />
            <Route path="/repositories" element={role === "admin" ? <RepositoriesPage token={token} /> : <Navigate to="/" replace />} />
            <Route path="/onboarding" element={role === "admin" ? <OnboardingPage token={token} /> : <Navigate to="/" replace />} />
            <Route path="/webhooks" element={<Navigate to="/repositories" replace />} />
            <Route path="/feishu" element={role === "admin" ? <Navigate to="/settings?tab=feishu" replace /> : <Navigate to="/" replace />} />
            <Route path="/events" element={<EventCenterPage token={token} canEdit={role === "admin"} />} />
            <Route path="/jobs" element={<JobsPage token={token} canEdit={role === "admin" || role === "reviewer"} canDelete={role === "admin"} />} />
            <Route path="/feedback" element={<FeedbackPage token={token} canAdmin={role === "admin"} />} />
            <Route path="/findings" element={<ReviewFindingsPage token={token} canEdit={role === "admin" || role === "reviewer"} />} />
            <Route path="/issues" element={<ReviewIssuesPage token={token} canEdit={role === "admin"} />} />
            <Route path="/effectiveness" element={<Navigate to={{ pathname: "/", search: location.search }} replace />} />
            <Route path="/premerge" element={<PremergePage token={token} />} />
            <Route path="/jobs/:id" element={<JobDetailPage token={token} canEdit={role === "admin"} canOperate={role === "admin" || role === "reviewer"} canFeedback={role === "admin" || role === "reviewer"} />} />
            <Route path="/operations" element={role === "admin" ? <OperationsPage token={token} /> : <Navigate to="/" replace />} />
            <Route path="/audit-logs" element={role === "admin" ? <AuditLogsPage token={token} /> : <Navigate to="/" replace />} />
            <Route path="/improvements/*" element={<Navigate to={role === "admin" ? "/operations" : "/"} replace />} />
            <Route path="/settings" element={role === "admin" ? <SystemSettingsPage token={token} /> : <Navigate to="/" replace />} />
            <Route path="/review-rules" element={role === "admin" ? <ReviewRulesPage token={token} /> : <Navigate to="/" replace />} />
            <Route path="/agent" element={role === "admin" ? <AgentCapabilitySettings token={token} /> : <Navigate to="/" replace />} />
            <Route path="/config-history" element={role === "admin" ? <ConfigHistoryPage token={token} /> : <Navigate to="/" replace />} />
            <Route path="/users" element={role === "admin" ? <Navigate to="/settings?tab=users" replace /> : <Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes></Suspense></PageErrorBoundary>
        </main>
    </div>
  );
}

/** 管理台入口；退出时清除敏感查询缓存。 */
export function App() {
  const [token, setToken] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [router] = useState(() => createBrowserRouter([{ path: "*", element: <WorkspaceRoute /> }]));
  const queryClient = useQueryClient();
  const access = useQuery({
    queryKey: ["access-health"],
    queryFn: () => apiRequest<Health>("", "/api/health"),
    retry: false,
    staleTime: 15000,
    // 瞬断时加快探活频率以便自动恢复，正常时每 30 秒检查一次。
    refetchInterval: (query) => (query.state.status === "error" ? 5000 : 30000),
  });
  const isDevMode = access.data?.auth_mode === "dev";
  const isUsersMode = access.data?.auth_mode === "users";
  const identity = useQuery({
    queryKey: ["auth-me", token],
    queryFn: () => apiRequest<{ id: number | null; username: string; role: "admin" | "reviewer" | "reader" }>(token, "/api/auth/me"),
    // 账号模式首次加载即携带同源 HttpOnly Cookie 探测已登录会话，刷新或改 URL 无需重登。
    enabled: !signedOut && Boolean(access.data) && (isDevMode || isUsersMode || Boolean(token)),
    // 只有非 401 的临时网络/网关抖动才短重试；401 说明会话失效，立刻退回登录页。
    retry: (failureCount, error) => !isUnauthorizedError(error) && failureCount < 2,
    retryDelay: 800,
  });

  // 仅在首次未拿到任何健康响应时显示连接失败页；已进入工作台后遇到短暂部署重连不卸载当前页面。
  if (access.isLoading && !access.data) return <div className="access-screen"><p className="query-state">正在连接本地服务…</p></div>;
  if (access.isError && !access.data) return <div className="access-screen"><div className="access-form" role="alert">
    <div className="access-symbol"><ShieldCheck size={30} /></div>
    <h1>无法连接管理服务</h1>
    <p className="access-copy">本地服务暂不可用，请确认服务已启动后重试。</p>
    <button className="button button-primary" type="button" onClick={() => void access.refetch()}><RefreshCw size={17} />重新连接</button>
  </div></div>;
  if (loggingOut) return <div className="access-screen"><p className="query-state" role="status">正在退出管理台…</p></div>;
  const sessionExpired = isUnauthorizedError(identity.error);
  const needsAccess = !isDevMode && (
    isUsersMode
      ? (sessionExpired || (!identity.isLoading && !identity.data))
      : (!token || sessionExpired || (identity.isError && !identity.data))
  );
  if (needsAccess || (signedOut && !isDevMode)) return <AccessScreen
    mode={isUsersMode ? "users" : "admin"} ldapEnabled={Boolean(access.data?.ldap_enabled)}
    onAccess={(nextToken) => { setToken(nextToken); setSignedOut(false); }} />;
  if (identity.isLoading && !identity.data) return <div className="access-screen"><p className="query-state">正在验证管理会话…</p></div>;

  const reconnecting = access.isError || (identity.isError && !sessionExpired);

  async function handleLogout() {
    if (loggingOut || !window.dispatchEvent(new Event("workspace-before-logout", { cancelable: true }))) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      if (isUsersMode || token.startsWith("session:")) {
        try {
          await apiRequest(token, "/api/auth/logout", { method: "POST" });
        } catch (error) {
          if (!isUnauthorizedError(error)) throw error;
        }
      }
      setSignedOut(true);
      setToken("");
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "access-health" });
      queryClient.getMutationCache().clear();
    } catch {
      setLogoutError("退出失败，请重试。");
    } finally {
      setLoggingOut(false);
    }
  }

  return <WorkspaceSession.Provider value={{
    token,
    role: identity.data?.role ?? "reader",
    username: identity.data?.username ?? "",
    authMode: access.data?.auth_mode ?? "dev",
    worker: access.data?.worker ?? "running",
    reconnecting,
    onLogout: handleLogout,
  }}>{logoutError && <p className="form-error logout-error" role="alert">{logoutError}</p>}<RouterProvider router={router} /></WorkspaceSession.Provider>;
}
