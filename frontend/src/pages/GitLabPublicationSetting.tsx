/**
 * @description 项目级 GitLab MR 合并门禁与行内评论配置
 *
 * 负责读取并保存 MR Commit Status 强门禁策略、汇总评论开关及行内评论最低级别；
 * 不修改飞书通知，不自动修改远端 GitLab 项目的合并检查开关。
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Collapse, Select, Switch, Tag } from "antd";
import { useId, useState } from "react";

import { apiRequest } from "../api/client";
import type {
  GitLabGateSetting,
  GitLabPublicationSettingData,
  ReviewFeedbackSummary,
  SeverityLevel,
} from "../api/types";
import { QueryState } from "../ui/QueryState";
import { useDraftStatus } from "../ui/useConfigurationDraft";
import type { DraftStatus } from "../ui/useConfigurationDraft";

const SEVERITY_OPTIONS: Array<{ label: string; value: SeverityLevel }> = [
  { label: "严重", value: "critical" },
  { label: "高危", value: "high" },
  { label: "中危", value: "medium" },
  { label: "低危", value: "low" },
];

const INLINE_MIN_OPTIONS: Array<{ label: string; value: SeverityLevel }> = [
  { label: "仅严重（critical）", value: "critical" },
  { label: "高危及以上（high+）", value: "high" },
  { label: "中危及以上（推荐）", value: "medium" },
  { label: "全部级别（含低危）", value: "low" },
];

const FEISHU_MIN_OPTIONS: Array<{ label: string; value: SeverityLevel }> = [
  { label: "仅严重（critical）", value: "critical" },
  { label: "高危及以上（high+）", value: "high" },
  { label: "中危及以上（medium+）", value: "medium" },
  { label: "全部级别（含低危）", value: "low" },
];

function sameSeverities(left: SeverityLevel[], right: SeverityLevel[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

/** GitLabPublicationSetting 组件参数。 */
export interface GitLabPublicationSettingProps {
  /** 内存口令。 */
  token: string;
  /** 项目 ID。 */
  repositoryId: number;
  /** 未保存草稿或保存期间阻止外层关闭。 */
  onStatusChange?: (status: DraftStatus) => void;
}

/** 项目编辑「结果发布」页签：集中配置 MR 合并门禁与行内评论过滤。 */
export function GitLabPublicationSetting({
  token,
  repositoryId,
  onStatusChange,
}: GitLabPublicationSettingProps) {
  const client = useQueryClient();
  const fieldId = useId();
  const gateId = useId();
  const summaryId = useId();
  const minSevId = useId();
  const feishuSevId = useId();

  const query = useQuery({
    queryKey: ["gitlab-publication", repositoryId],
    queryFn: () =>
      apiRequest<GitLabPublicationSettingData>(
        token,
        `/api/repositories/${repositoryId}/gitlab-publication`,
      ),
  });

  const gateQuery = useQuery({
    queryKey: ["gitlab-gate", repositoryId],
    queryFn: () =>
      apiRequest<GitLabGateSetting>(token, `/api/repositories/${repositoryId}/gitlab-gate`),
  });

  const feedbackSummary = useQuery({
    queryKey: ["review-feedback-summary"],
    queryFn: () => apiRequest<ReviewFeedbackSummary[]>(token, "/api/review-feedback/summary"),
  });
  const feishuSeverity: SeverityLevel =
    (Array.isArray(feedbackSummary.data) ? feedbackSummary.data : []).find(
      (item) => item.repository_id === repositoryId,
    )?.minimum_severity ?? "medium";
  const saveFeishuSeverity = useMutation({
    mutationFn: (minimum_severity: SeverityLevel) =>
      apiRequest<{ minimum_severity: SeverityLevel }>(
        token,
        `/api/repositories/${repositoryId}/notification-policy`,
        { method: "PUT", body: JSON.stringify({ minimum_severity }) },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["review-feedback-summary"] });
    },
  });

  const [gateDraft, setGateDraft] = useState<{
    enabled: boolean;
    block_severities: SeverityLevel[];
    summary_comment_enabled: boolean;
  } | null>(null);
  const [gateSavedNotice, setGateSavedNotice] = useState(false);

  const save = useMutation({
    mutationFn: (payload: { enabled: boolean; minimum_severity?: SeverityLevel }) =>
      apiRequest<GitLabPublicationSettingData>(
        token,
        `/api/repositories/${repositoryId}/gitlab-publication`,
        { method: "PUT", body: JSON.stringify(payload) },
      ),
    onSuccess: (result) => {
      // 服务端确认后立即更新显示，避免异步重取期间开关短暂回弹。
      client.setQueryData(["gitlab-publication", repositoryId], result);
      void client.invalidateQueries({ queryKey: ["gitlab-publication", repositoryId] });
    },
  });

  const saveGate = useMutation({
    mutationFn: (payload: {
      enabled: boolean;
      block_severities: SeverityLevel[];
      summary_comment_enabled: boolean;
    }) =>
      apiRequest<GitLabGateSetting>(token, `/api/repositories/${repositoryId}/gitlab-gate`, {
        method: "PUT",
        body: JSON.stringify({
          enabled: payload.enabled,
          block_severities: payload.block_severities,
          summary_comment_enabled: payload.summary_comment_enabled,
        }),
      }),
    onSuccess: (result) => {
      client.setQueryData(["gitlab-gate", repositoryId], result);
      setGateDraft(null);
      setGateSavedNotice(true);
      void client.invalidateQueries({ queryKey: ["gitlab-gate", repositoryId] });
    },
  });

  const serverGate: {
    enabled: boolean;
    block_severities: SeverityLevel[];
    summary_comment_enabled: boolean;
  } = gateQuery.data
    ? {
        enabled: gateQuery.data.enabled,
        block_severities: gateQuery.data.block_severities,
        summary_comment_enabled: gateQuery.data.summary_comment_enabled,
      }
    : {
        enabled: false,
        block_severities: ["critical", "high", "medium"],
        summary_comment_enabled: true,
      };
  const currentGate = gateDraft ?? serverGate;
  const gateDirty =
    gateDraft !== null &&
    (gateDraft.enabled !== serverGate.enabled ||
      gateDraft.summary_comment_enabled !== serverGate.summary_comment_enabled ||
      !sameSeverities(gateDraft.block_severities, serverGate.block_severities));
  const gateInvalid = currentGate.block_severities.length === 0;

  useDraftStatus(
    gateDirty,
    save.isPending || saveGate.isPending || saveFeishuSeverity.isPending,
    onStatusChange,
  );

  const updateGateDraft = (
    patch: Partial<{
      enabled: boolean;
      block_severities: SeverityLevel[];
      summary_comment_enabled: boolean;
    }>,
  ) => {
    setGateSavedNotice(false);
    setGateDraft({ ...currentGate, ...patch });
  };

  return (
    <div className="publication-sections-stack">
      <section className="section repository-publication-setting publication-card">
        <div className="publication-section-heading publication-card-head">
          <div className="publication-card-head-left">
            <h3>GitLab 行内评论</h3>
          </div>
          <Tag>自动保存</Tag>
        </div>
        <p className="publication-section-description">
          将可定位的新增行发现发布到 MR，需项目令牌具备创建 discussion 的权限。
        </p>
        <QueryState
          loading={query.isLoading}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
        <div className="publication-fields">
          <div className="publication-toggle-row">
            <div>
              <label htmlFor={fieldId}>向 MR 发布可定位的评审发现</label>
              <p id={`${fieldId}-help`}>合并前与合并后 MR 均可按严重度门槛发布行内评论。</p>
            </div>
            <Switch
              id={fieldId}
              aria-label="向 MR 发布可定位的评审发现"
              aria-describedby={`${fieldId}-help`}
              checked={query.data?.enabled ?? false}
              disabled={save.isPending || !query.data}
              loading={save.isPending}
              onChange={(enabled) =>
                save.mutate({
                  enabled,
                  ...(query.data?.minimum_severity
                    ? { minimum_severity: query.data.minimum_severity }
                    : {}),
                })
              }
            />
          </div>
          <div className="publication-toggle-row publication-row-divider">
            <div>
              <label htmlFor={minSevId}>行内评论最低级别</label>
              <p>低于此级别的发现不发至代码行，仅保留在报告与 MR 汇总评论中。</p>
            </div>
            <Select<SeverityLevel>
              id={minSevId}
              aria-label="行内评论最低级别"
              value={query.data?.minimum_severity ?? "medium"}
              options={INLINE_MIN_OPTIONS}
              disabled={save.isPending || !query.data}
              style={{ width: 248 }}
              onChange={(minimum_severity) =>
                save.mutate({ enabled: query.data?.enabled ?? false, minimum_severity })
              }
            />
          </div>
        </div>
        {save.isPending && (
          <p className="publication-save-status" role="status">
            正在保存行内评论配置…
          </p>
        )}
        {save.error && (
          <Alert
            type="error"
            showIcon
            title={`保存失败：${save.error.message}`}
            description="配置未确认更新，请重新操作开关。"
          />
        )}
        {save.isSuccess && (
          <p className="publication-save-status" role="status">
            行内评论配置已保存
          </p>
        )}
      </section>

      <section className="section repository-publication-setting publication-card">
        <div className="publication-section-heading publication-card-head">
          <div className="publication-card-head-left">
            <h3>MR 合并门禁</h3>
            <Tag color={serverGate.enabled ? "blue" : "default"}>
              {serverGate.enabled ? "已开启" : "未开启"}
            </Tag>
          </div>
          <Tag color="orange">手动保存</Tag>
        </div>
        <p className="publication-section-description">
          通过 Commit Status（<code>open-code-review/gate</code>）绑定 MR 流水线；命中阻断级别、部分完成或评审失败时阻断合并，需修复重审或由管理员填写原因放行。
        </p>
        <QueryState
          loading={gateQuery.isLoading}
          error={gateQuery.error}
          onRetry={() => void gateQuery.refetch()}
        />
        <div className="publication-fields">
          <div className="publication-toggle-row">
            <div>
              <label htmlFor={gateId}>启用 MR 合并门禁</label>
              <p id={`${gateId}-help`}>
                需先开启「合并前 MR 评审」，并在 GitLab 勾选 Pipelines must succeed 正式强阻断。
              </p>
            </div>
            <Switch
              id={gateId}
              aria-label="启用 MR 合并门禁"
              aria-describedby={`${gateId}-help`}
              checked={currentGate.enabled}
              disabled={saveGate.isPending || !gateQuery.data}
              onChange={(enabled) => updateGateDraft({ enabled })}
            />
          </div>

          <div className="publication-severity-row publication-row-divider">
            <div>
              <span className="publication-field-label">阻断合并的严重级别</span>
              <p className="publication-field-help">至少选择 1 个级别</p>
              {gateInvalid && (
                <p className="publication-validation" role="alert">
                  请至少选择一个阻断级别
                </p>
              )}
            </div>
            <Checkbox.Group
              aria-label="阻断合并的严重级别"
              options={SEVERITY_OPTIONS}
              value={currentGate.block_severities}
              disabled={saveGate.isPending || !gateQuery.data}
              onChange={(values) =>
                updateGateDraft({
                  block_severities: SEVERITY_OPTIONS.map((item) => item.value).filter((level) =>
                    values.includes(level),
                  ),
                })
              }
            />
          </div>

          <div className="publication-toggle-row publication-row-divider">
            <div>
              <label htmlFor={summaryId}>原地更新 MR 汇总评论</label>
              <p id={`${summaryId}-help`}>
                在 MR 顶层维护单条评审摘要与阻断项清单，新提交自动更新不刷屏。
              </p>
            </div>
            <Switch
              id={summaryId}
              aria-label="原地更新 MR 汇总评论"
              aria-describedby={`${summaryId}-help`}
              checked={currentGate.summary_comment_enabled}
              disabled={saveGate.isPending || !gateQuery.data}
              onChange={(summary_comment_enabled) => updateGateDraft({ summary_comment_enabled })}
            />
          </div>

          <div className="publication-save-row">
            <span
              className={`repository-footer-status${gateDirty ? " is-dirty" : gateSavedNotice ? " is-saved" : ""}`}
              role="status"
            >
              <span className="repository-status-dot" aria-hidden="true" />
              <span>
                {saveGate.isPending
                  ? "正在保存门禁配置…"
                  : gateDirty
                    ? "有未保存的门禁更改，保存后对后续任务生效"
                    : gateSavedNotice
                      ? "门禁配置已保存"
                      : "当前门禁配置已保存"}
              </span>
            </span>
            <Button
              type="primary"
              disabled={!gateDirty || gateInvalid || saveGate.isPending}
              loading={saveGate.isPending}
              onClick={() => saveGate.mutate(currentGate)}
            >
              保存门禁配置
            </Button>
          </div>
        </div>
        {saveGate.error && (
          <Alert type="error" showIcon title={`门禁配置保存失败：${saveGate.error.message}`} />
        )}
        <div className="publication-trigger-help publication-guide-box publication-guide-box-plain">
          <Collapse
            ghost
            size="small"
            items={[
              {
                key: "gate-setup",
                label: (
                  <div className="publication-guide-head">
                    <span>GitLab 侧如何生效强阻断？</span>
                    <span className="repository-form-card-meta">
                      3 步完成 Pipelines must succeed 配置
                    </span>
                  </div>
                ),
                children: (
                  <div className="publication-setup-help">
                    <ol>
                      <li>
                        确认项目访问令牌具备 <code>api</code> scope 且角色为{" "}
                        <strong>Developer 及以上</strong>，并在「接入诊断」重新验证 GitLab API。
                      </li>
                      <li>
                        先在本页开启门禁作为观察模式，确认 MR 流水线中正常挂载{" "}
                        <code>open-code-review/gate</code> 状态。
                      </li>
                      <li>
                        进入 GitLab 项目的{" "}
                        <strong>Settings → Merge requests → Merge checks</strong>，勾选{" "}
                        <strong>Pipelines must succeed</strong> 即可强制阻断不合规 MR 合并。
                      </li>
                    </ol>
                  </div>
                ),
              },
            ]}
          />
        </div>
      </section>

      <section className="section repository-publication-setting publication-card">
        <div className="publication-section-heading publication-card-head">
          <div className="publication-card-head-left">
            <h3>飞书通知摘要</h3>
          </div>
          <Tag>自动保存</Tag>
        </div>
        <div className="publication-fields">
          <div className="publication-toggle-row">
            <div>
              <label htmlFor={feishuSevId}>重点发现最低级别</label>
              <p>控制飞书通知卡片重点摘录的最低严重级别。</p>
            </div>
            <Select<SeverityLevel>
              id={feishuSevId}
              aria-label="重点发现最低级别"
              value={feishuSeverity}
              options={FEISHU_MIN_OPTIONS}
              disabled={saveFeishuSeverity.isPending || !Array.isArray(feedbackSummary.data)}
              style={{ width: 248 }}
              onChange={(minimum_severity) => saveFeishuSeverity.mutate(minimum_severity)}
            />
          </div>
        </div>
        {saveFeishuSeverity.error && (
          <Alert type="error" showIcon title={`保存失败：${saveFeishuSeverity.error.message}`} />
        )}
        {saveFeishuSeverity.isSuccess && (
          <p className="publication-save-status" role="status">
            飞书通知级别已保存
          </p>
        )}
      </section>
    </div>
  );
}
