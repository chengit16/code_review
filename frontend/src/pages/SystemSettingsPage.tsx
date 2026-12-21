/** @description 将模型、飞书通知和访问权限组合为管理员系统设置页；旧规则与自建 Agent 链接自动跳转独立入口。 */

import { useState } from "react";
import type { KeyboardEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { FeishuHooksPage } from "./FeishuHooksPage";
import { FeedbackAutomationSettings } from "./feedback/FeedbackAutomationSettings";
import { UsersPage } from "./UsersPage";
import { SettingsPage } from "./SettingsPage";
import { PageHeader } from "../ui/PageHeader";

const tabs = [
  { id: "model", label: "评审模型" },
  { id: "feishu", label: "飞书通知" },
  { id: "feedback", label: "优化反馈联动" },
  { id: "users", label: "访问权限" },
];

/** 配置切换采用自动激活，方向键和首尾键同时移动焦点与当前标签。 */
function handleTabKey(event: KeyboardEvent<HTMLAnchorElement>) {
  const links = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLAnchorElement>("[role=tab]") ?? []);
  const current = links.indexOf(event.currentTarget);
  let next: number;
  switch (event.key) {
    case "ArrowRight": next = (current + 1) % links.length; break;
    case "ArrowLeft": next = (current - 1 + links.length) % links.length; break;
    case "Home": next = 0; break;
    case "End": next = links.length - 1; break;
    default: return;
  }
  event.preventDefault();
  links[next]?.focus();
  links[next]?.click();
}

/** 仅挂载当前配置面板，离开标签时清理该面板的表单及密钥草稿，不更改后台配置。 */
export function SystemSettingsPage({ token }: {
  /** 内存中的管理口令或会话；页面入口仅向管理员开放。 */ token: string;
}) {
  const [params] = useSearchParams();
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null);
  const requestedTab = params.get("tab");
  if (requestedTab === "rules") {
    const next = new URLSearchParams(params);
    next.delete("tab");
    const suffix = next.toString();
    return <Navigate to={suffix ? `/review-rules?${suffix}` : "/review-rules"} replace />;
  }
  if (requestedTab === "agent") {
    const next = new URLSearchParams(params);
    next.delete("tab");
    const suffix = next.toString();
    return <Navigate to={suffix ? `/agent?${suffix}` : "/agent"} replace />;
  }
  const tab = tabs.find((item) => item.id === requestedTab)?.id ?? "model";

  return <div className="page system-settings-page">
    <PageHeader title="系统设置" actions={<div ref={setActionsHost} />} />
    <div className="settings-tabs" role="tablist" aria-label="系统设置分类">
      {tabs.map((item) => {
        const target = new URLSearchParams(params);
        target.set("tab", item.id);
        return <Link key={item.id} id={`settings-tab-${item.id}`} role="tab" to={`?${target}`}
          aria-selected={tab === item.id} aria-controls={`settings-panel-${item.id}`}
          tabIndex={tab === item.id ? 0 : -1} onKeyDown={handleTabKey}
          className={`repository-editor-tab${tab === item.id ? " is-active" : ""}`}>
          {item.label}
        </Link>;
      })}
    </div>
    <div id={`settings-panel-${tab}`} role="tabpanel" aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>
      {tab === "model" && <SettingsPage token={token} embedded actionsHost={actionsHost} />}
      {tab === "feishu" && <FeishuHooksPage token={token} embedded actionsHost={actionsHost} />}
      {tab === "feedback" && <FeedbackAutomationSettings token={token} embedded />}
      {tab === "users" && <UsersPage token={token} embedded />}
    </div>
  </div>;
}
