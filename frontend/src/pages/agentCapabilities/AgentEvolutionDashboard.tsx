/**
 * @description 自建 Agent 追平度看板、四维漏报归因、自动进化版本时间轴（含 Skill Diff 与一键回滚）及待观察样本池。
 *
 * 负责展示指标、下钻任务与触发受控管理动作；所有模型与回放执行均由后端 Worker 异步完成。
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Divider,
  Drawer,
  Empty,
  Progress,
  Row,
  Segmented,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { ArrowUpCircle, Ban, ExternalLink, Eye } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { IconAction } from "../../ui/IconAction";

import { agentCatalogKey } from "../../api/agentCapabilities";
import {
  evolutionDashboardKey,
  getEvolutionDashboard,
  getEvolutionRunDetail,
  getEvolutionSamples,
  rollbackEvolutionRun,
  shadowSettingsKey,
  triggerManualEvolution,
  updateEvolutionSampleStatus,
} from "../../api/agentEvolution";
import type {
  EvolutionRunSummary,
  EvolutionSampleItem,
  SkillDiffEntry,
} from "../../api/agentEvolution";
import { QueryState } from "../../ui/QueryState";

/** 追平度与自动进化看板 Props。 */
export interface AgentEvolutionDashboardProps {
  /** 当前管理会话令牌。 */
  token: string;
}

const runStatusMeta: Record<
  EvolutionRunSummary["status"],
  { label: string; color: string }
> = {
  queued: { label: "排队中", color: "default" },
  running: { label: "执行中", color: "processing" },
  skipped: { label: "已跳过", color: "default" },
  rejected: { label: "门禁拦截", color: "warning" },
  published: { label: "已发布", color: "success" },
  rolled_back: { label: "已回滚", color: "error" },
  failed: { label: "失败", color: "error" },
};

const actionLabels: Record<SkillDiffEntry["action"], { label: string; color: string }> = {
  add: { label: "新增", color: "green" },
  merge: { label: "合并", color: "blue" },
  refine: { label: "精炼", color: "geekblue" },
  retire: { label: "淘汰", color: "red" },
};

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function EvolutionRunDrawer({
  token,
  runId,
  onClose,
  onRolledBack,
}: {
  token: string;
  runId: number | null;
  onClose: () => void;
  onRolledBack: () => void;
}) {
  const { modal, message } = App.useApp();
  const detail = useQuery({
    queryKey: ["agent-evolution-run", runId],
    enabled: runId !== null,
    queryFn: ({ signal }) => getEvolutionRunDetail(token, runId as number, signal),
  });
  const rollback = useMutation({
    mutationFn: (id: number) =>
      rollbackEvolutionRun(token, id, {
        reason: "管理员在进化看板手动一键回滚",
        pause_auto_publish: true,
      }),
    onSuccess: () => {
      message.success("已回滚至上一稳定方案并暂停自动发布");
      onRolledBack();
      void detail.refetch();
    },
    onError: (error) => {
      message.error(error.message);
    },
  });

  const data = detail.data;
  const gates = (data?.gate_metrics ?? {}) as Record<string, unknown>;
  const failedGates = Array.isArray(gates.failed_gates) ? (gates.failed_gates as string[]) : [];

  return (
    <Drawer
      title={runId ? `进化批次 #${runId}` : "进化批次详情"}
      open={runId !== null}
      width={720}
      onClose={onClose}
      extra={
        data?.status === "published" ? (
          <Button
            danger
            loading={rollback.isPending}
            onClick={() =>
              modal.confirm({
                title: `回滚进化批次 #${data.id}？`,
                content: `将平台默认方案切回 #${data.basis_scheme_id ?? 1}，并暂停下一轮自动发布。`,
                okText: "确认回滚",
                okButtonProps: { danger: true },
                onOk: () => rollback.mutateAsync(data.id).then(() => undefined),
              })
            }
          >
            一键回滚至 #{data.basis_scheme_id ?? 1}
          </Button>
        ) : null
      }
    >
      <QueryState
        loading={detail.isPending}
        error={detail.error}
        onRetry={() => void detail.refetch()}
      />
      {data && (
        <div className="agent-settings-stack">
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="状态">
              <Tag color={runStatusMeta[data.status].color}>{runStatusMeta[data.status].label}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="触发来源">
              {data.trigger_source === "scheduled" ? "每日定时" : "手动触发"}
            </Descriptions.Item>
            <Descriptions.Item label="基线 → 候选方案">
              #{data.basis_scheme_id ?? "—"} → #{data.candidate_scheme_id ?? "—"}
            </Descriptions.Item>
            <Descriptions.Item label="原因">{data.reason ?? "—"}</Descriptions.Item>
          </Descriptions>

          {Object.keys(gates).length > 0 && (
            <Card size="small" title="配对回放与三道防线成绩单">
              <Row gutter={[12, 12]}>
                <Col span={8}>
                  <Statistic
                    title="漏报修复"
                    value={`${Number(gates.missed_repaired ?? 0)} / ${Number(gates.missed_total ?? 0)}`}
                  />
                </Col>
                <Col span={8}>
                  <Statistic
                    title="锚点保留率"
                    value={formatPercent(
                      typeof gates.anchor_retention_rate === "number"
                        ? gates.anchor_retention_rate
                        : null,
                    )}
                  />
                </Col>
                <Col span={8}>
                  <Statistic
                    title="额外发现核验率"
                    value={formatPercent(
                      typeof gates.extra_findings_verified_rate === "number"
                        ? gates.extra_findings_verified_rate
                        : null,
                    )}
                  />
                </Col>
              </Row>
              {failedGates.length > 0 && (
                <Alert
                  className="agent-editor-actions"
                  type="warning"
                  showIcon
                  title={`未通过门禁：${failedGates.join("、")}`}
                />
              )}
            </Card>
          )}

          <Card size="small" title={`Skill 文本变更（${data.skill_diff.length} 项）`}>
            {data.skill_diff.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本批次无 Skill 改动" />
            ) : (
              <div className="agent-settings-stack">
                {data.skill_diff.map((entry, idx) => (
                  <Card
                    key={`${entry.action}-${entry.after_skill_id ?? entry.before_skill_id ?? idx}`}
                    size="small"
                    title={
                      <Space>
                        <Tag color={actionLabels[entry.action].color}>
                          {actionLabels[entry.action].label}
                        </Tag>
                        <span>{entry.after?.name ?? entry.before?.name ?? "Skill"}</span>
                      </Space>
                    }
                  >
                    {entry.rationale && <p className="agent-diff-rationale">{entry.rationale}</p>}
                    <div className="agent-skill-diff-grid">
                      <div>
                        <span className="agent-diff-heading">
                          变更前 {entry.before ? `(${entry.before.pattern})` : ""}
                        </span>
                        <pre className="agent-diff-pre">{entry.before?.body ?? "（新增，无旧版本）"}</pre>
                      </div>
                      <div>
                        <span className="agent-diff-heading">
                          变更后 {entry.after ? `(${entry.after.pattern})` : ""}
                        </span>
                        <pre className="agent-diff-pre">{entry.after?.body ?? "（已淘汰）"}</pre>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </Drawer>
  );
}

function ObservationPoolDrawer({
  token,
  open,
  onClose,
  onUpdated,
}: {
  token: string;
  open: boolean;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { message } = App.useApp();
  const samples = useQuery({
    queryKey: ["agent-evolution-observation-pool"],
    enabled: open,
    queryFn: ({ signal }) =>
      getEvolutionSamples(token, { generalization_status: "pending_observation", limit: 100 }, signal),
  });
  const update = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "generalizable" | "ignored" }) =>
      updateEvolutionSampleStatus(token, id, status),
    onSuccess: () => {
      message.success("已更新样本状态");
      void samples.refetch();
      onUpdated();
    },
    onError: (error) => {
      message.error(error.message);
    },
  });

  const columns: ColumnsType<EvolutionSampleItem> = [
    {
      title: "仓库与位置",
      key: "location",
      width: "34%",
      render: (_, item) => (
        <div>
          <strong>{item.repository_name}</strong>
          <div className="agent-break">
            {item.path ?? "—"}
            {item.line ? `:${item.line}` : ""}
          </div>
        </div>
      ),
    },
    {
      title: "模式摘要与依据",
      key: "pattern",
      width: "48%",
      render: (_, item) => (
        <div className="agent-break">
          <div>{item.abstracted_pattern ?? "—"}</div>
          {item.judge_rationale && (
            <small className="agent-diff-rationale">{item.judge_rationale}</small>
          )}
        </div>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 124,
      render: (_, item) => (
        <div className="table-icon-actions">
          <Tooltip title={`查看任务 #${item.job_id}`}>
            <Link className="table-icon-link" aria-label={`查看任务 #${item.job_id}`} to={`/jobs/${item.job_id}`}>
              <ExternalLink size={15} />
            </Link>
          </Tooltip>
          <IconAction
            className="table-icon-btn"
            label="升入全局池"
            hint="升入全局池"
            type="text"
            size="small"
            icon={<ArrowUpCircle size={15} />}
            loading={update.isPending}
            onClick={() => update.mutate({ id: item.id, status: "generalizable" })}
          />
          <Divider type="vertical" className="table-icon-divider" />
          <IconAction
            className="table-icon-btn is-danger"
            label="忽略"
            hint="忽略样本"
            type="text"
            size="small"
            danger
            icon={<Ban size={15} />}
            loading={update.isPending}
            onClick={() => update.mutate({ id: item.id, status: "ignored" })}
          />
        </div>
      ),
    },
  ];

  return (
    <Drawer title="单项目待观察样本池" open={open} width={760} onClose={onClose}>
      <QueryState
        loading={samples.isPending}
        error={samples.error}
        onRetry={() => void samples.refetch()}
      />
      {samples.data && (
        <Table
          size="small"
          tableLayout="fixed"
          rowKey="id"
          columns={columns}
          dataSource={samples.data}
          pagination={{ pageSize: 10 }}
          locale={{ emptyText: "当前无待观察样本" }}
        />
      )}
    </Drawer>
  );
}

/** 自建 Agent 语义追平度、漏报归因、微调准备度及自动进化版本台账看板。 */
export function AgentEvolutionDashboard({ token }: AgentEvolutionDashboardProps) {
  const [days, setDays] = useState<number>(30);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [observationOpen, setObservationOpen] = useState(false);
  const { modal, message } = App.useApp();
  const queryClient = useQueryClient();

  const dashboard = useQuery({
    queryKey: evolutionDashboardKey(days),
    queryFn: ({ signal }) => getEvolutionDashboard(token, days, signal),
  });

  const trigger = useMutation({
    mutationFn: () => triggerManualEvolution(token, { window_days: days, force: false }),
    onSuccess: (created) => {
      message.success(`已入队手动进化批次 #${created.id}`);
      void dashboard.refetch();
    },
    onError: (error) => {
      message.error(error.message);
    },
  });

  const data = dashboard.data;
  const totalMissedAttr = data
    ? data.attribution.missing_skill +
      data.attribution.truncated_budget +
      data.attribution.missing_cross_file_context +
      data.attribution.project_specific
    : 0;
  const crossFileRatio =
    data && totalMissedAttr > 0
      ? data.attribution.missing_cross_file_context / totalMissedAttr
      : 0;

  const runColumns: ColumnsType<EvolutionRunSummary> = [
    { title: "批次", dataIndex: "id", width: "10%", render: (id: number) => `#${id}` },
    {
      title: "触发",
      dataIndex: "trigger_source",
      width: "12%",
      render: (src: string) => (src === "scheduled" ? "每日定时" : "手动"),
    },
    {
      title: "方案变更",
      key: "scheme",
      width: "18%",
      render: (_, row) =>
        row.candidate_scheme_id
          ? `#${row.basis_scheme_id ?? "—"} → #${row.candidate_scheme_id}`
          : `#${row.basis_scheme_id ?? "—"}（未生成新方案）`,
    },
    {
      title: "状态",
      dataIndex: "status",
      width: "13%",
      render: (status: EvolutionRunSummary["status"]) => (
        <Tag color={runStatusMeta[status].color}>{runStatusMeta[status].label}</Tag>
      ),
    },
    {
      title: "门禁摘要",
      key: "gates",
      width: "23%",
      render: (_, row) => {
        const g = row.gate_metrics as Record<string, unknown>;
        if (!g || g.missed_total === undefined) {
          if (row.status === "failed" && row.reason) {
            const raw = row.reason.trim();
            const friendly = /^['"][a-zA-Z0-9_]+['"]$/.test(raw)
              ? `历史批次字段读取异常（${raw}）`
              : raw;
            return <span className="agent-run-error" title={raw}>{friendly}</span>;
          }
          return row.reason ?? "—";
        }
        return `修复 ${Number(g.missed_repaired ?? 0)}/${Number(g.missed_total)} · 锚点 ${formatPercent(
          typeof g.anchor_retention_rate === "number" ? g.anchor_retention_rate : null,
        )}`;
      },
    },
    {
      title: "开始时间",
      dataIndex: "started_at",
      width: "17%",
    },
    {
      title: "操作",
      key: "action",
      width: 72,
      render: (_, row) => (
        <div className="table-icon-actions">
          <IconAction
            className="table-icon-btn"
            label="详情"
            hint="查看进化详情"
            type="text"
            size="small"
            icon={<Eye size={15} />}
            onClick={() => setSelectedRunId(row.id)}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="agent-settings-stack">
      <div className="agent-settings-list-heading">
        <Segmented
          size="small"
          className="agent-evolution-days"
          value={days}
          options={[
            { label: "近 7 天", value: 7 },
            { label: "近 30 天", value: 30 },
            { label: "近 90 天", value: 90 },
          ]}
          onChange={(v) => setDays(Number(v))}
        />
        <Space wrap>
          <Button onClick={() => setObservationOpen(true)}>
            待观察池 ({data?.pending_observation_count ?? 0})
          </Button>
          <Button
            type="primary"
            loading={trigger.isPending}
            onClick={() =>
              modal.confirm({
                title: "入队一次自动 Skill 进化与回放？",
                content: "将在后台独立执行，不影响正常代码评审。",
                okText: "确认入队",
                onOk: () => trigger.mutateAsync().then(() => undefined),
              })
            }
          >
            手动触发进化
          </Button>
        </Space>
      </div>

      <QueryState
        loading={dashboard.isPending}
        error={dashboard.error}
        onRetry={() => void dashboard.refetch()}
      />

      {data && (
        <>
          <Row gutter={[12, 12]} align="stretch">
            <Col xs={24} sm={12} lg={6}>
              <Card size="small" className="agent-kpi-card">
                <Statistic
                  title="对 OCR 有效发现语义召回率"
                  value={formatPercent(data.semantic_recall_rate)}
                  suffix={
                    <Tag color="blue">
                      {data.matched_positive}/{data.matched_positive + data.missed_positive}
                    </Tag>
                  }
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card size="small" className="agent-kpi-card">
                <Statistic
                  title="当前默认方案"
                  value={`#${data.default_scheme_id}`}
                  suffix={<Tag className="agent-scheme-name-tag">{data.default_scheme_name}</Tag>}
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card size="small" className="agent-kpi-card">
                <Statistic
                  title="待消化缺 Skill 漏报"
                  value={data.undigested_missing_skill}
                  suffix={
                    <Tag color={data.undigested_missing_skill >= 3 ? "green" : "default"}>
                      {data.undigested_missing_skill >= 3 ? "已达进化门槛" : "满 3 条触发"}
                    </Tag>
                  }
                />
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card size="small" className="agent-kpi-card">
                <Statistic
                  title="近窗口影子双跑"
                  value={data.performance.completed_shadow_runs}
                  suffix={
                    <Tag color={data.performance.failed_shadow_runs > 0 ? "warning" : "default"}>
                      失败 {data.performance.failed_shadow_runs}
                    </Tag>
                  }
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={[12, 12]} align="stretch">
            <Col xs={24}>
              <Card
                size="small"
                className="agent-kpi-card"
                title="四维漏报归因分布"
                extra={
                  crossFileRatio >= 0.4 ? (
                    <Tag color="volcano">跨文件上下文占比 ≥ 40% · 建议补充补查规则</Tag>
                  ) : null
                }
              >
                <div className="agent-attribution-list">
                  {[
                    { key: "missing_skill", label: "缺通用 Skill", count: data.attribution.missing_skill },
                    {
                      key: "truncated_budget",
                      label: "分页/预算截断",
                      count: data.attribution.truncated_budget,
                    },
                    {
                      key: "missing_cross_file_context",
                      label: "缺跨文件上下文",
                      count: data.attribution.missing_cross_file_context,
                    },
                    {
                      key: "project_specific",
                      label: "单项目约定（待观察池）",
                      count: data.attribution.project_specific,
                    },
                  ].map((item) => {
                    const pct =
                      totalMissedAttr > 0 ? Math.round((item.count / totalMissedAttr) * 100) : 0;
                    return (
                      <div key={item.key} className="agent-attribution-row">
                        <div className="agent-settings-list-heading">
                          <span>{item.label}</span>
                          <strong>
                            {item.count} ({pct}%)
                          </strong>
                        </div>
                        <Progress percent={pct} showInfo={false} size="small" />
                      </div>
                    );
                  })}
                </div>
              </Card>
            </Col>
          </Row>

          <Card size="small" title="自动进化版本时间轴">
            <Table
              size="small"
              tableLayout="fixed"
              rowKey="id"
              columns={runColumns}
              dataSource={data.recent_runs}
              pagination={false}
              scroll={{ x: 760 }}
              locale={{ emptyText: "尚未执行自动进化批次" }}
            />
          </Card>

          <Collapse
            size="small"
            className="agent-advanced-collapse"
            items={[{
              key: "finetuning",
              label: (
                <Space size={8}>
                  <span>微调训练样本积累（SFT / DPO）</span>
                  <Tag color={data.finetuning.ready ? "green" : "default"}>
                    {data.finetuning.ready ? "已达启动条件" : "持续沉淀中"}
                  </Tag>
                </Space>
              ),
              children: (
                <div className="agent-attribution-list">
                  <div className="agent-attribution-row">
                    <div className="agent-settings-list-heading">
                      <span>SFT 样本（正例 + 静默页）</span>
                      <strong>
                        {data.finetuning.sft_positive_count + data.finetuning.clean_silent_count} /{" "}
                        {data.finetuning.sft_target}
                      </strong>
                    </div>
                    <Progress
                      percent={Math.min(
                        100,
                        Math.round(
                          ((data.finetuning.sft_positive_count +
                            data.finetuning.clean_silent_count) /
                            data.finetuning.sft_target) *
                            100,
                        ),
                      )}
                      showInfo={false}
                      size="small"
                    />
                  </div>
                  <div className="agent-attribution-row">
                    <div className="agent-settings-list-heading">
                      <span>DPO 误报反例对</span>
                      <strong>
                        {data.finetuning.dpo_negative_count} / {data.finetuning.dpo_target}
                      </strong>
                    </div>
                    <Progress
                      percent={Math.min(
                        100,
                        Math.round(
                          (data.finetuning.dpo_negative_count / data.finetuning.dpo_target) * 100,
                        ),
                      )}
                      showInfo={false}
                      size="small"
                    />
                  </div>
                </div>
              ),
            }]}
          />
        </>
      )}

      <EvolutionRunDrawer
        token={token}
        runId={selectedRunId}
        onClose={() => setSelectedRunId(null)}
        onRolledBack={() => {
          void dashboard.refetch();
          void queryClient.invalidateQueries({ queryKey: agentCatalogKey });
          void queryClient.invalidateQueries({ queryKey: shadowSettingsKey });
        }}
      />

      <ObservationPoolDrawer
        token={token}
        open={observationOpen}
        onClose={() => setObservationOpen(false)}
        onUpdated={() => void dashboard.refetch()}
      />
    </div>
  );
}
