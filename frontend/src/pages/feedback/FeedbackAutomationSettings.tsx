/**
 * @description 系统设置「优化反馈联动」面板：配置本仓库可写 GitLab 凭据、模型与档位 2 自动开关。
 *
 * 仅向管理员展示，服务端负责鉴权与 Token 加密存储；不回显已保存 Token 明文。
 */

import { useQuery } from "@tanstack/react-query";
import { Alert, App, Button, Input, InputNumber, Select, Spin, Switch } from "antd";
import { useEffect, useState } from "react";

import { apiRequest } from "../../api/client";
import {
  fetchFeedbackConfig,
  testFeedbackConfig,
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

/** 管理员配置优化反馈审核通过后的 GitLab Issue、开发分支与档位 2 代码草稿联动。 */
export function FeedbackAutomationSettings({
  token,
  embedded = false,
}: FeedbackAutomationSettingsProps) {
  const { message } = App.useApp();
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
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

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
    setTestResult(null);
    try {
      await updateFeedbackConfig(token, {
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
      message.success("优化反馈自动化联动配置已保存");
      await configQuery.refetch();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testFeedbackConfig(token);
      setTestResult(`连接成功：${result.project_name}（分支 ${result.base_branch} @ ${result.head_sha}）`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "连通性校验失败");
    } finally {
      setTesting(false);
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
            <strong>启用审核通过后自动分析、建 Issue 与提开发分支（方案 B · 档位 2）</strong>
            <Switch checked={enabled} onChange={setEnabled} />
          </div>

          <div className="feedback-config-grid">
            <div className="feedback-field">
              <label htmlFor="fb-cfg-url">本仓库 GitLab 地址</label>
              <Input
                id="fb-cfg-url"
                value={gitlabUrl}
                placeholder="https://gitlab.example.com"
                onChange={(event) => setGitlabUrl(event.target.value)}
              />
            </div>

            <div className="feedback-field">
              <label htmlFor="fb-cfg-project">本仓库 Project ID</label>
              <InputNumber
                id="fb-cfg-project"
                min={1}
                value={projectId}
                style={{ width: "100%" }}
                placeholder="例如：42"
                onChange={(val) => setProjectId(typeof val === "number" ? val : null)}
              />
            </div>

            <div className="feedback-field">
              <label htmlFor="fb-cfg-branch">基线分支</label>
              <Input
                id="fb-cfg-branch"
                value={baseBranch}
                placeholder="main"
                onChange={(event) => setBaseBranch(event.target.value)}
              />
            </div>

            <div className="feedback-field">
              <label htmlFor="fb-cfg-model">分析与草稿 AI 模型</label>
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
          </div>

          <div className="feedback-field">
            <label htmlFor="fb-cfg-token">
              本仓库专用可写 GitLab Token（与代码评审只读 Token 隔离，保存后不回显）
            </label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Input.Password
                id="fb-cfg-token"
                value={gitlabToken}
                style={{ flex: "1 1 280px" }}
                placeholder={cfg?.has_gitlab_token ? "已保存加密凭据；留空保持不变，输入新值即覆盖" : "请输入具备 api 写权限的 Project Access Token"}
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
                  {clearToken ? "已标记清空" : "清空已存凭据"}
                </Button>
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Switch size="small" checked={autoDraftCode} onChange={setAutoDraftCode} />
              <span>自动生成并提交代码草稿（档位 2）</span>
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Switch size="small" checked={autoCreateMr} onChange={setAutoCreateMr} />
              <span>自动创建 Draft MR（绝不自动合并）</span>
            </label>
          </div>

          {testResult && <Alert type="success" showIcon message={testResult} />}

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Button type="primary" loading={saving} onClick={() => void handleSave()}>
              保存配置
            </Button>
            <Button loading={testing} onClick={() => void handleTest()}>
              测试 GitLab 连通性
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
