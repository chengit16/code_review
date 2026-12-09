/**
 * @description 全局影子双跑、独立并发通道、模型分工、日预算熔断与自动进化开关配置面板。
 *
 * 负责读取和保存全仓影子配置；保留乐观锁草稿语义，出现 409 冲突时保留本地未提交更改。
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Tag,
} from "antd";

import {
  getShadowSettings,
  saveShadowSettings,
  shadowSettingsKey,
} from "../../api/agentEvolution";
import type { ShadowSettings, ShadowSettingsInput } from "../../api/agentEvolution";
import { apiRequest } from "../../api/client";
import type { ModelConfiguration } from "../../api/types";
import { QueryState } from "../../ui/QueryState";
import { useConfigurationDraft } from "../../ui/useConfigurationDraft";

/** 全局影子配置面板 Props。 */
export interface AgentShadowSettingsProps {
  /** 当前管理会话令牌。 */
  token: string;
}

function toInput(value: ShadowSettings): ShadowSettingsInput {
  return {
    version: value.version,
    auto_shadow_enabled: value.auto_shadow_enabled,
    shadow_concurrency: value.shadow_concurrency,
    default_shadow_model_profile_id: value.default_shadow_model_profile_id,
    evolution_model_profile_id: value.evolution_model_profile_id,
    judge_model_profile_id: value.judge_model_profile_id,
    page_lines: value.page_lines,
    max_reads: value.max_reads,
    max_output_tokens: value.max_output_tokens,
    timeout_seconds: value.timeout_seconds,
    daily_shadow_token_limit: value.daily_shadow_token_limit,
    daily_evolution_token_limit: value.daily_evolution_token_limit,
    evolution_schedule_time: value.evolution_schedule_time,
    auto_publish_enabled: value.auto_publish_enabled,
    auto_rollback_enabled: value.auto_rollback_enabled,
  };
}

function ShadowEditor({
  token,
  value,
  models,
}: {
  token: string;
  value: ShadowSettings;
  models: ModelConfiguration[];
}) {
  const baseline = toInput(value);
  const draft = useConfigurationDraft(baseline);
  const input = draft.value ?? baseline;
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: () => saveShadowSettings(token, input),
    onSuccess: (updated) => {
      queryClient.setQueryData(shadowSettingsKey, updated);
      draft.saved();
    },
  });

  const compatibleModels = models.filter(
    (item) => item.provider === "openai" || item.provider === "dashscope",
  );
  const modelOptions = [
    { value: 0, label: "跟随系统默认启用模型" },
    ...compatibleModels.map((item) => ({
      value: item.id,
      label: `${item.name} · ${item.model}`,
    })),
  ];

  const budgetPercent =
    value.daily_shadow_token_limit > 0
      ? Math.min(100, Math.round((value.today_shadow_tokens / value.daily_shadow_token_limit) * 100))
      : null;

  const statusText = save.isPending
    ? "正在保存全局影子配置…"
    : draft.dirty
      ? "有未保存的更改，保存后生效"
      : save.isSuccess
        ? "全局影子配置已保存"
        : "当前配置已保存";

  return (
    <div className="agent-settings-stack">
      <Row gutter={[12, 12]} align="stretch">
        <Col xs={24} sm={8}>
          <Card size="small" className="agent-kpi-card">
            <Statistic
              title="全量影子状态"
              value={value.auto_shadow_enabled ? "已开启" : "未开启"}
              suffix={
                value.shadow_budget_exhausted ? (
                  <Tag color="error">今日已熔断</Tag>
                ) : (
                  <Tag color={value.auto_shadow_enabled ? "blue" : "default"}>
                    独立并发 {value.shadow_concurrency}
                  </Tag>
                )
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small" className="agent-kpi-card">
            <Statistic
              title="今日影子 Token 用量"
              value={value.today_shadow_tokens}
              suffix={
                budgetPercent !== null ? (
                  <Tag color={budgetPercent >= 90 ? "warning" : "default"}>{budgetPercent}%</Tag>
                ) : (
                  <Tag>不限额</Tag>
                )
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small" className="agent-kpi-card">
            <Statistic
              title="每日定时进化（北京时间）"
              value={value.evolution_schedule_time}
              suffix={
                <Tag color={value.auto_publish_enabled ? "green" : "gold"}>
                  {value.auto_publish_enabled ? "自动发布" : "仅生成草稿"}
                </Tag>
              }
            />
          </Card>
        </Col>
      </Row>

      <Form layout="vertical" disabled={save.isPending} onFinish={() => save.mutate()}>
        {!input.auto_shadow_enabled ? (
          <Card size="small" title="全量仓库自动影子双跑">
            <div className="agent-settings-list-heading">
              <span>当前未开启全量影子双跑，开启后可配置独立并发、模型分工、日预算熔断与每日定时进化。</span>
              <Switch
                id="shadow-auto-enabled"
                aria-label="开启全量仓库自动影子双跑"
                checked={input.auto_shadow_enabled}
                onChange={(checked) => draft.setValue({ ...input, auto_shadow_enabled: checked })}
              />
            </div>
          </Card>
        ) : (
        <div className="agent-shadow-grid">
          <Card size="small" title="全量并发双跑与模型分工">
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item label="开启全量仓库自动影子双跑" htmlFor="shadow-auto-enabled">
                  <Switch
                    id="shadow-auto-enabled"
                    checked={input.auto_shadow_enabled}
                    onChange={(checked) => draft.setValue({ ...input, auto_shadow_enabled: checked })}
                  />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="影子独立并发上限（1–10）" htmlFor="shadow-concurrency">
                  <InputNumber
                    id="shadow-concurrency"
                    min={1}
                    max={10}
                    style={{ width: "100%" }}
                    value={input.shadow_concurrency}
                    onChange={(v) =>
                      draft.setValue({ ...input, shadow_concurrency: Number(v ?? 2) })
                    }
                  />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item label="全局默认影子模型" htmlFor="shadow-default-model">
              <Select
                id="shadow-default-model"
                value={input.default_shadow_model_profile_id ?? 0}
                options={modelOptions}
                onChange={(v) =>
                  draft.setValue({ ...input, default_shadow_model_profile_id: v || null })
                }
              />
            </Form.Item>
            <Form.Item label="进化强推理模型" htmlFor="shadow-evolution-model">
              <Select
                id="shadow-evolution-model"
                value={input.evolution_model_profile_id ?? 0}
                options={modelOptions}
                onChange={(v) =>
                  draft.setValue({ ...input, evolution_model_profile_id: v || null })
                }
              />
            </Form.Item>
            <Form.Item label="语义裁判模型" htmlFor="shadow-judge-model">
              <Select
                id="shadow-judge-model"
                value={input.judge_model_profile_id ?? 0}
                options={modelOptions}
                onChange={(v) =>
                  draft.setValue({ ...input, judge_model_profile_id: v || null })
                }
              />
            </Form.Item>
          </Card>

          <Card size="small" title="预算熔断与每日自动进化">
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item label="影子日 Token 熔断上限（0 为不限）" htmlFor="shadow-daily-limit">
                  <InputNumber
                    id="shadow-daily-limit"
                    min={0}
                    max={1_000_000_000}
                    step={50_000}
                    style={{ width: "100%" }}
                    value={input.daily_shadow_token_limit}
                    onChange={(v) =>
                      draft.setValue({ ...input, daily_shadow_token_limit: Number(v ?? 0) })
                    }
                  />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="进化日 Token 上限（0 为不限）" htmlFor="shadow-evo-limit">
                  <InputNumber
                    id="shadow-evo-limit"
                    min={0}
                    max={1_000_000_000}
                    step={50_000}
                    style={{ width: "100%" }}
                    value={input.daily_evolution_token_limit}
                    onChange={(v) =>
                      draft.setValue({ ...input, daily_evolution_token_limit: Number(v ?? 0) })
                    }
                  />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item label="每日定时进化时刻（北京时间 HH:MM）" htmlFor="shadow-schedule-time">
              <Input
                id="shadow-schedule-time"
                value={input.evolution_schedule_time}
                maxLength={5}
                placeholder="02:00"
                onChange={(event) =>
                  draft.setValue({ ...input, evolution_schedule_time: event.target.value })
                }
              />
            </Form.Item>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item label="门禁通过自动发布" htmlFor="shadow-auto-publish">
                  <Switch
                    id="shadow-auto-publish"
                    checked={input.auto_publish_enabled}
                    onChange={(checked) =>
                      draft.setValue({ ...input, auto_publish_enabled: checked })
                    }
                  />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="线上异常自动回滚" htmlFor="shadow-auto-rollback">
                  <Switch
                    id="shadow-auto-rollback"
                    checked={input.auto_rollback_enabled}
                    onChange={(checked) =>
                      draft.setValue({ ...input, auto_rollback_enabled: checked })
                    }
                  />
                </Form.Item>
              </Col>
            </Row>
            <Collapse
              size="small"
              ghost
              className="agent-advanced-collapse"
              items={[
                {
                  key: "advanced",
                  label: "高级分页与超时限制",
                  children: (
                    <Row gutter={12}>
                      <Col span={12}>
                        <Form.Item label="单页差异行数" htmlFor="shadow-page-lines">
                          <InputNumber
                            id="shadow-page-lines"
                            min={20}
                            max={200}
                            style={{ width: "100%" }}
                            value={input.page_lines}
                            onChange={(v) =>
                              draft.setValue({ ...input, page_lines: Number(v ?? 80) })
                            }
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item label="最大翻页数（0 为不限）" htmlFor="shadow-max-reads">
                          <InputNumber
                            id="shadow-max-reads"
                            min={0}
                            max={1000}
                            style={{ width: "100%" }}
                            value={input.max_reads}
                            onChange={(v) =>
                              draft.setValue({ ...input, max_reads: Number(v ?? 0) })
                            }
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          label="单页输出 Token 上限（0 为不限）"
                          htmlFor="shadow-max-output"
                        >
                          <InputNumber
                            id="shadow-max-output"
                            min={0}
                            max={65536}
                            step={256}
                            style={{ width: "100%" }}
                            value={input.max_output_tokens}
                            onChange={(v) =>
                              draft.setValue({ ...input, max_output_tokens: Number(v ?? 0) })
                            }
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item label="单次超时秒数（0 为不限）" htmlFor="shadow-timeout">
                          <InputNumber
                            id="shadow-timeout"
                            min={0}
                            max={3600}
                            style={{ width: "100%" }}
                            value={input.timeout_seconds}
                            onChange={(v) =>
                              draft.setValue({ ...input, timeout_seconds: Number(v ?? 0) })
                            }
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                  ),
                },
              ]}
            />
          </Card>
        </div>
        )}

        <footer className="agent-shadow-save-bar">
          <span className={`repository-footer-status${draft.dirty ? " is-dirty" : save.isSuccess ? " is-saved" : ""}`} role="status">
            <span className="repository-status-dot" aria-hidden="true" />
            <span>{statusText}</span>
          </span>
          <Space wrap>
            {draft.dirty && <Button onClick={draft.saved} disabled={save.isPending}>放弃更改</Button>}
            <Button type="primary" htmlType="submit" loading={save.isPending} disabled={!draft.dirty}>
              保存全局影子配置
            </Button>
          </Space>
        </footer>
      </Form>

      {save.error && (
        <Alert
          type="error"
          showIcon
          title={save.error.message}
        />
      )}
    </div>
  );
}

/** 系统设置中的全量影子双跑与自动进化配置面板。 */
export function AgentShadowSettings({ token }: AgentShadowSettingsProps) {
  const settings = useQuery({
    queryKey: shadowSettingsKey,
    queryFn: ({ signal }) => getShadowSettings(token, signal),
  });
  const models = useQuery({
    queryKey: ["model-profiles"],
    queryFn: ({ signal }) => apiRequest<ModelConfiguration[]>(token, "/api/model-profiles", { signal }),
  });
  return (
    <div className="agent-settings-stack">
      <QueryState
        loading={settings.isPending || models.isPending}
        error={settings.error ?? models.error}
        onRetry={() => {
          void settings.refetch();
          void models.refetch();
        }}
      />
      {settings.data && models.data && (
        <ShadowEditor token={token} value={settings.data} models={models.data} />
      )}
    </div>
  );
}
