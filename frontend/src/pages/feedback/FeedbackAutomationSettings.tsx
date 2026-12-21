/**
 * @description 系统设置「优化反馈联动」面板：配置本平台本地仓库模式与业务项目 GitLab 联动。
 *
 * 仅向管理员展示，服务端负责鉴权与 Token 加密存储；不回显已保存 Token 明文。
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Input, InputNumber, Select, Spin, Switch } from "antd";
import { ChevronDown, Search } from "lucide-react";
import { useRef, useState } from "react";

import { ApiError, apiRequest } from "../../api/client";
import {
  fetchFeedbackConfig,
  testFeedbackConfig,
  testFeedbackLocalRepo,
  updateFeedbackConfig,
} from "../../api/feedback";
import { UnsavedChangesGuard } from "../../ui/UnsavedChangesGuard";
import { PageHeader } from "../../ui/PageHeader";
import type { FeedbackAutomationConfig } from "../../api/feedback";
import "../../styles/feedback.css";

interface ModelProfileOption {
  id: number;
  name: string;
  model: string;
}

type FeedbackConfigDraft = ReturnType<typeof toDraft>;

function toDraft(config: FeedbackAutomationConfig) {
  return {
    version: config.version,
    platform_enabled: config.platform_enabled,
    local_repo_path: config.local_repo_path,
    local_base_branch: config.local_base_branch || "master",
    local_auto_push: config.local_auto_push,
    repository_enabled: config.repository_enabled,
    enabled: config.enabled,
    gitlab_url: config.gitlab_url,
    gitlab_project_id: config.gitlab_project_id,
    base_branch: config.base_branch || "main",
    model_profile_id: config.model_profile_id,
    auto_draft_code: config.auto_draft_code,
    auto_create_mr: config.auto_create_mr,
    gitlab_token: "",
    clear_gitlab_token: false,
  };
}

/** 联动配置面板参数。 */
export interface FeedbackAutomationSettingsProps {
  /** 管理会话或口令。 */
  token: string;
  /** 是否嵌入在系统设置标签页内。 */
  embedded?: boolean;
}

/** 管理员配置平台本身（本地 Git 直连）与已接入业务项目（GitLab 联动）的 AI 自动化参数。 */
export function FeedbackAutomationSettings({
  token,
  embedded = false,
}: FeedbackAutomationSettingsProps) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<FeedbackConfigDraft | null>(null);
  const savingRef = useRef(false);
  const [conflict, setConflict] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testingLocal, setTestingLocal] = useState(false);
  const [localResult, setLocalResult] = useState<string | null>(null);
  const [testingGitLab, setTestingGitLab] = useState(false);
  const [gitlabResult, setGitlabResult] = useState<string | null>(null);

  const configQuery = useQuery({
    queryKey: ["feedback-config"],
    queryFn: ({ signal }) => fetchFeedbackConfig(token, signal),
  });

  const profilesQuery = useQuery({
    queryKey: ["model-profiles"],
    queryFn: ({ signal }) => apiRequest<ModelProfileOption[]>(token, "/api/model-profiles", { signal }),
  });

  const cfg = configQuery.data;
  const saved = cfg ? toDraft(cfg) : null;
  const form = draft ?? saved;
  const versionChanged = Boolean(draft && cfg && draft.version !== cfg.version);
  const blocked = configQuery.isError || configQuery.isFetching || versionChanged || conflict;

  function change<K extends keyof FeedbackConfigDraft>(key: K, value: FeedbackConfigDraft[K]) {
    if (!form || savingRef.current) return;
    setDraft((current) => {
      const baseline = current ?? form;
      const next = { ...baseline, [key]: value };
      return JSON.stringify(next) === JSON.stringify(saved) ? null : next;
    });
  }

  async function handleSave() {
    if (!draft || blocked || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setLocalResult(null);
    setGitlabResult(null);
    try {
      const { version, gitlab_token, clear_gitlab_token, ...fields } = draft;
      const updated = await updateFeedbackConfig(token, {
        ...fields,
        local_repo_path: fields.local_repo_path.trim(),
        local_base_branch: fields.local_base_branch.trim() || "master",
        gitlab_url: fields.gitlab_url.trim(),
        base_branch: fields.base_branch.trim() || "main",
        gitlab_token: gitlab_token.trim() || undefined,
        clear_gitlab_token,
        expected_version: version,
      });
      queryClient.setQueryData(["feedback-config"], updated);
      setDraft(null);
      message.success("优化反馈联动配置已保存");
      void queryClient.invalidateQueries({ queryKey: ["feedback-targets"] });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        void configQuery.refetch();
      }
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleTestLocal() {
    setTestingLocal(true);
    setLocalResult(null);
    try {
      const res = await testFeedbackLocalRepo(token);
      setLocalResult(`本地仓库可用：${res.repo_path}（基线 ${res.base_branch} @ ${res.head_sha}）`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "本地仓库检测失败");
    } finally {
      setTestingLocal(false);
    }
  }

  async function handleTestGitLab() {
    setTestingGitLab(true);
    setGitlabResult(null);
    try {
      const res = await testFeedbackConfig(token);
      setGitlabResult(`GitLab 连接成功：${res.project_name}（分支 ${res.base_branch} @ ${res.head_sha}）`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "连通性校验失败");
    } finally {
      setTestingGitLab(false);
    }
  }

  if (configQuery.isLoading) {
    return <div className="list-surface" style={{ textAlign: "center", padding: 32 }}><Spin /></div>;
  }

  if (!form) return <div className="list-surface catalog-empty" role="alert">
    <strong>无法读取优化反馈联动配置</strong>
    <p>读取成功后可编辑和保存配置。</p>
    <Button type="primary" onClick={() => void configQuery.refetch()} loading={configQuery.isFetching}>重新读取</Button>
  </div>;

  return (
    <div className={embedded ? "feedback-config-page" : "page feedback-config-page"}>
      {!embedded && <PageHeader title="优化反馈联动" headingLevel={1} />}

      <UnsavedChangesGuard dirty={Boolean(draft)} />
      {configQuery.isError && <Alert type="error" showIcon title="无法核对当前配置，已暂停保存"
        action={<Button onClick={() => void configQuery.refetch()} loading={configQuery.isFetching}>重新读取</Button>} />}
      {(versionChanged || conflict) && <Alert type="warning" showIcon title="配置已更新，当前草稿仍保留"
        action={<Button disabled={!configQuery.isSuccess || configQuery.isFetching} onClick={() => {
          if (!window.confirm("放弃当前草稿并载入最新配置？")) return;
          setDraft(null);
          setConflict(false);
        }}>载入最新配置</Button>} />}
      <fieldset className="configuration-fields feedback-config-layout" disabled={saving}>
      <section className="list-surface feedback-general feedback-config-card">
        <div className="feedback-drawer-stack">
          <h2>AI 分析与草稿</h2>
          <div className="feedback-config-grid">
            <div className="feedback-field">
              <label htmlFor="fb-cfg-model">分析与草稿模型</label>
              <Select
                id="fb-cfg-model"
                allowClear
                placeholder="复用当前启用的评审模型"
                value={form.model_profile_id ?? undefined}
                onChange={(val) => change("model_profile_id", val ?? null)}
                options={(profilesQuery.data ?? []).map((p) => ({
                  value: p.id,
                  label: `${p.name} (${p.model})`,
                }))}
              />
            </div>
            <div className="feedback-field">
              <span className="feedback-field-caption">草稿生成</span>
              <div className="feedback-switch-row">
                <label htmlFor="fb-auto-draft">自动生成并提交代码草稿</label>
                <Switch id="fb-auto-draft" aria-label="自动生成并提交代码草稿" disabled={saving} checked={form.auto_draft_code} onChange={(value) => change("auto_draft_code", value)} />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="list-surface feedback-platform feedback-config-card">
        <div className="feedback-drawer-stack">
          <div className="feedback-card-head">
            <h2 id="fb-platform-label">本平台 · 本地 Git</h2>
            <Switch aria-labelledby="fb-platform-label" disabled={saving} checked={form.platform_enabled} onChange={(value) => change("platform_enabled", value)} />
          </div>

          <div className="feedback-config-grid">
            <div className="feedback-field">
              <label htmlFor="fb-local-path">本地仓库路径</label>
              <Input
                id="fb-local-path"
                value={form.local_repo_path}
                placeholder="留空自动探测"
                onChange={(event) => change("local_repo_path", event.target.value)}
              />
            </div>

            <div className="feedback-field">
              <label htmlFor="fb-local-branch">本地基线分支</label>
              <Input
                id="fb-local-branch"
                value={form.local_base_branch}
                placeholder="master"
                onChange={(event) => change("local_base_branch", event.target.value)}
              />
            </div>
          </div>

          <div className="feedback-switch-row">
            <label htmlFor="fb-auto-push">自动推送分支至 origin</label>
            <Switch id="fb-auto-push" aria-label="自动推送分支至 origin" disabled={saving} checked={form.local_auto_push} onChange={(value) => change("local_auto_push", value)} />
          </div>

          <div className="feedback-platform-footer">
            <details className="feedback-gitlab-details">
              <summary><span>平台 GitLab 联动</span><ChevronDown size={14} aria-hidden="true" /></summary>
              <div className="feedback-drawer-stack" style={{ marginTop: 12 }}>
                <div className="feedback-switch-row">
                  <label htmlFor="fb-remote-gitlab">本平台改用远程 GitLab API</label>
                  <Switch id="fb-remote-gitlab" size="small" aria-label="本平台改用远程 GitLab API" disabled={saving} checked={form.enabled} onChange={(value) => change("enabled", value)} />
                </div>
                <div className="feedback-config-grid">
                  <div className="feedback-field">
                    <label htmlFor="fb-cfg-url">平台 GitLab 地址</label>
                    <Input
                      id="fb-cfg-url"
                      value={form.gitlab_url}
                      placeholder="https://gitlab.example.com"
                      onChange={(event) => change("gitlab_url", event.target.value)}
                    />
                  </div>
                  <div className="feedback-field">
                    <label htmlFor="fb-cfg-project">平台 Project ID</label>
                    <InputNumber
                      id="fb-cfg-project"
                      min={1}
                      value={form.gitlab_project_id}
                      style={{ width: "100%" }}
                      onChange={(val) => change("gitlab_project_id", typeof val === "number" ? val : null)}
                    />
                  </div>
                  <div className="feedback-field">
                    <label htmlFor="fb-cfg-branch">平台 GitLab 基线分支</label>
                    <Input
                      id="fb-cfg-branch"
                      value={form.base_branch}
                      placeholder="main"
                      onChange={(event) => change("base_branch", event.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <Button size="small" loading={testingGitLab} onClick={() => void handleTestGitLab()}>
                    测试平台 GitLab 连通性
                  </Button>
                </div>
                {gitlabResult && <Alert type="success" showIcon message={gitlabResult} />}
              </div>
            </details>
            <Button icon={<Search size={14} />} loading={testingLocal} onClick={() => void handleTestLocal()}>
              检测本地仓库
            </Button>
          </div>
          {localResult && <Alert type="success" showIcon message={localResult} />}
        </div>
      </section>

      <section className="list-surface feedback-config-card">
        <div className="feedback-drawer-stack">
          <div className="feedback-card-head">
            <h2 id="fb-repo-label">业务项目 · GitLab</h2>
            <Switch aria-labelledby="fb-repo-label" disabled={saving} checked={form.repository_enabled} onChange={(value) => change("repository_enabled", value)} />
          </div>

          {form.repository_enabled && (
            <>
              <div className="feedback-field">
                <label htmlFor="fb-cfg-token">
                  GitLab 可写 Token（可选）
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <Input.Password
                    id="fb-cfg-token"
                    value={form.gitlab_token}
                    placeholder={cfg?.has_gitlab_token ? "已保存加密凭据；留空保持不变" : "留空时尝试使用项目凭据"}
                    onChange={(event) => {
                      setDraft({ ...form, gitlab_token: event.target.value, clear_gitlab_token: event.target.value ? false : form.clear_gitlab_token });
                    }}
                  />
                  {cfg?.has_gitlab_token && (
                    <Button
                      danger={form.clear_gitlab_token}
                      onClick={() => {
                        setDraft({ ...form, clear_gitlab_token: !form.clear_gitlab_token, gitlab_token: "" });
                      }}
                    >
                      {form.clear_gitlab_token ? "已标记清空" : "清空"}
                    </Button>
                  )}
                </div>
              </div>

              <div className="feedback-switch-row">
                <label htmlFor="fb-auto-mr">自动创建 Draft MR</label>
                <Switch id="fb-auto-mr" aria-label="自动创建 Draft MR" disabled={saving} checked={form.auto_create_mr} onChange={(value) => change("auto_create_mr", value)} />
              </div>

              <div className="feedback-info-banner">仅创建草稿合并请求，不会自动合并。</div>
            </>
          )}
        </div>
      </section>
      </fieldset>
      <div className="list-surface feedback-config-save">
        <span className={`feedback-save-status${draft ? " is-dirty" : blocked ? " is-warn" : " is-saved"}`} role="status">{saving ? "正在保存" : blocked ? "配置待核对" : draft ? "有未保存的更改" : "当前配置已保存"}</span>
        <Button type="primary" loading={saving} disabled={!draft || blocked} onClick={() => void handleSave()}>
          保存配置
        </Button>
      </div>
    </div>
  );
}
