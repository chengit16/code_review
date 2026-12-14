/**
 * @description 系统设置「优化反馈联动」面板：配置本平台本地仓库模式与业务项目 GitLab 联动。
 *
 * 仅向管理员展示，服务端负责鉴权与 Token 加密存储；不回显已保存 Token 明文。
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Input, InputNumber, Select, Spin, Switch } from "antd";
import { useEffect, useState } from "react";

import { apiRequest } from "../../api/client";
import {
  fetchFeedbackConfig,
  testFeedbackConfig,
  testFeedbackLocalRepo,
  updateFeedbackConfig,
} from "../../api/feedback";
import { PageHeader } from "../../ui/PageHeader";
import "../../styles/feedback.css";

interface ModelProfileOption {
  id: number;
  name: string;
  model: string;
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
  const [platformEnabled, setPlatformEnabled] = useState(true);
  const [localRepoPath, setLocalRepoPath] = useState("");
  const [localBaseBranch, setLocalBaseBranch] = useState("master");
  const [localAutoPush, setLocalAutoPush] = useState(false);
  const [repositoryEnabled, setRepositoryEnabled] = useState(true);

  const [enabled, setEnabled] = useState(false);
  const [gitlabUrl, setGitlabUrl] = useState("");
  const [projectId, setProjectId] = useState<number | null>(null);
  const [baseBranch, setBaseBranch] = useState("main");
  const [gitlabToken, setGitlabToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [modelProfileId, setModelProfileId] = useState<number | null>(null);
  const [autoDraftCode, setAutoDraftCode] = useState(true);
  const [autoCreateMr, setAutoCreateMr] = useState(true);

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

  useEffect(() => {
    const cfg = configQuery.data;
    if (!cfg) return;
    setPlatformEnabled(cfg.platform_enabled);
    setLocalRepoPath(cfg.local_repo_path);
    setLocalBaseBranch(cfg.local_base_branch || "master");
    setLocalAutoPush(cfg.local_auto_push);
    setRepositoryEnabled(cfg.repository_enabled);
    setEnabled(cfg.enabled);
    setGitlabUrl(cfg.gitlab_url);
    setProjectId(cfg.gitlab_project_id);
    setBaseBranch(cfg.base_branch || "main");
    setModelProfileId(cfg.model_profile_id);
    setAutoDraftCode(cfg.auto_draft_code);
    setAutoCreateMr(cfg.auto_create_mr);
    setGitlabToken("");
    setClearToken(false);
  }, [configQuery.data]);

  async function handleSave() {
    setSaving(true);
    setLocalResult(null);
    setGitlabResult(null);
    try {
      await updateFeedbackConfig(token, {
        platform_enabled: platformEnabled,
        local_repo_path: localRepoPath.trim(),
        local_base_branch: localBaseBranch.trim() || "master",
        local_auto_push: localAutoPush,
        repository_enabled: repositoryEnabled,
        enabled,
        gitlab_url: gitlabUrl.trim(),
        gitlab_project_id: projectId,
        base_branch: baseBranch.trim() || "main",
        gitlab_token: gitlabToken.trim() ? gitlabToken.trim() : undefined,
        clear_gitlab_token: clearToken,
        model_profile_id: modelProfileId,
        auto_draft_code: autoDraftCode,
        auto_create_mr: autoCreateMr,
        expected_version: configQuery.data?.version,
      });
      setGitlabToken("");
      setClearToken(false);
      message.success("优化反馈联动配置已保存");
      await configQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ["feedback-targets"] });
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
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

  const cfg = configQuery.data;

  return (
    <div className={embedded ? "" : "page"}>
      {!embedded && <PageHeader title="优化反馈联动" headingLevel={1} />}

      <section className="list-surface">
        <div className="feedback-drawer-stack">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <strong>本平台（Code Review 平台本身 · 本地仓库模式）</strong>
            <Switch checked={platformEnabled} onChange={setPlatformEnabled} />
          </div>

          <div className="feedback-config-grid">
            <div className="feedback-field">
              <label htmlFor="fb-local-path">本地 Git 仓库路径（留空自动探测）</label>
              <Input
                id="fb-local-path"
                value={localRepoPath}
                placeholder="自动探测本地 platform-repo 或当前仓库根目录"
                onChange={(event) => setLocalRepoPath(event.target.value)}
              />
            </div>

            <div className="feedback-field">
              <label htmlFor="fb-local-branch">本地基线分支</label>
              <Input
                id="fb-local-branch"
                value={localBaseBranch}
                placeholder="master"
                onChange={(event) => setLocalBaseBranch(event.target.value)}
              />
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Switch size="small" checked={localAutoPush} onChange={setLocalAutoPush} />
              <span>提交草稿后自动推送分支至 origin 远端</span>
            </label>
            <Button size="small" loading={testingLocal} onClick={() => void handleTestLocal()}>
              检测本地仓库
            </Button>
          </div>

          {localResult && <Alert type="success" showIcon message={localResult} />}
        </div>
      </section>

      <section className="list-surface">
        <div className="feedback-drawer-stack">
          <strong>通用 AI 分析与草稿设置</strong>
          <div className="feedback-config-grid">
            <div className="feedback-field">
              <label htmlFor="fb-cfg-model">AI 分析与草稿模型</label>
              <Select
                id="fb-cfg-model"
                allowClear
                placeholder="默认复用当前启用的评审模型"
                value={modelProfileId ?? undefined}
                onChange={(val) => setModelProfileId(val ?? null)}
                options={(profilesQuery.data ?? []).map((p) => ({
                  value: p.id,
                  label: `${p.name} (${p.model})`,
                }))}
              />
            </div>
            <div className="feedback-field" style={{ justifyContent: "flex-end" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8, height: 40 }}>
                <Switch size="small" checked={autoDraftCode} onChange={setAutoDraftCode} />
                <span>自动生成并提交代码草稿（档位 2）</span>
              </label>
            </div>
          </div>
        </div>
      </section>

      <section className="list-surface">
        <div className="feedback-drawer-stack">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <strong>已接入业务项目（复用项目配置中的 GitLab 仓库）</strong>
            <Switch checked={repositoryEnabled} onChange={setRepositoryEnabled} />
          </div>

          {repositoryEnabled && (
            <>
              <div className="feedback-field">
                <label htmlFor="fb-cfg-token">
                  GitLab 可写 Token（可选；未填时尝试复用对应项目凭据）
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <Input.Password
                    id="fb-cfg-token"
                    value={gitlabToken}
                    placeholder={cfg?.has_gitlab_token ? "已保存加密凭据；留空保持不变" : "具备 api 写权限的 GitLab Token"}
                    onChange={(event) => {
                      setGitlabToken(event.target.value);
                      if (event.target.value) setClearToken(false);
                    }}
                  />
                  {cfg?.has_gitlab_token && (
                    <Button
                      danger={clearToken}
                      onClick={() => {
                        setClearToken((prev) => !prev);
                        setGitlabToken("");
                      }}
                    >
                      {clearToken ? "已标记清空" : "清空"}
                    </Button>
                  )}
                </div>
              </div>

              <div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <Switch size="small" checked={autoCreateMr} onChange={setAutoCreateMr} />
                  <span>业务项目自动创建 Draft MR（绝不自动合并）</span>
                </label>
              </div>
            </>
          )}

          <details>
            <summary style={{ cursor: "pointer", fontSize: 13, color: "#666" }}>
              进阶：本平台源码如托管在 GitLab，可在此覆盖远程联动
            </summary>
            <div className="feedback-drawer-stack" style={{ marginTop: 12 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Switch size="small" checked={enabled} onChange={setEnabled} />
                <span>本平台改用远程 GitLab API（覆盖本地仓库模式）</span>
              </label>
              <div className="feedback-config-grid">
                <div className="feedback-field">
                  <label htmlFor="fb-cfg-url">平台 GitLab 地址</label>
                  <Input
                    id="fb-cfg-url"
                    value={gitlabUrl}
                    placeholder="https://gitlab.example.com"
                    onChange={(event) => setGitlabUrl(event.target.value)}
                  />
                </div>
                <div className="feedback-field">
                  <label htmlFor="fb-cfg-project">平台 Project ID</label>
                  <InputNumber
                    id="fb-cfg-project"
                    min={1}
                    value={projectId}
                    style={{ width: "100%" }}
                    onChange={(val) => setProjectId(typeof val === "number" ? val : null)}
                  />
                </div>
                <div className="feedback-field">
                  <label htmlFor="fb-cfg-branch">平台 GitLab 基线分支</label>
                  <Input
                    id="fb-cfg-branch"
                    value={baseBranch}
                    placeholder="main"
                    onChange={(event) => setBaseBranch(event.target.value)}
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

          <div>
            <Button type="primary" loading={saving} onClick={() => void handleSave()}>
              保存配置
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
