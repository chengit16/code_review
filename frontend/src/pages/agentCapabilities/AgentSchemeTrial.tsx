/** @description 预览历史任务命中范围，确认后独立运行草稿。 */

import { useQuery } from "@tanstack/react-query";
import { Alert, App, AutoComplete, Button, Card, Space, Table, Tag } from "antd";
import { Play } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { getSchemeTrials, previewScheme } from "../../api/agentCapabilities";
import { createAgentComparison, getAgentComparisons } from "../../api/agentComparisons";
import { apiRequest } from "../../api/client";
import { createCommandId } from "../../api/commandId";
import type { ReviewJob } from "../../api/types";
import { Status } from "../../ui/Status";
import { formatTime } from "../../ui/format";
import { useCapabilityAction, useCapabilityCheck } from "./capabilityActions";

/** 预览由 Worker 读取固定提交，用户另行确认试跑。 */
export function AgentSchemeTrial({ token, schemeId }: { token: string; schemeId: number }) {
  const [jobText, setJobText] = useState("");
  const parsedJob = /^\d+$/.test(jobText.trim()) ? Number(jobText.trim()) : null;
  const job = parsedJob && parsedJob >= 1 ? parsedJob : null;
  const [checkId, setCheckId] = useState<number | null>(null);
  const action = useCapabilityAction();
  const check = useCapabilityCheck(token, checkId);
  const preview = check.data?.result;
  const { modal } = App.useApp();
  const navigate = useNavigate();
  const trials = useQuery({ queryKey: ["agent-scheme-trials", schemeId], staleTime: 0,
    queryFn: ({ signal }) => getSchemeTrials(token, schemeId, signal) });
  const recentJobs = useQuery({
    queryKey: ["agent-trial-recent-jobs"],
    staleTime: 30000,
    queryFn: ({ signal }) => apiRequest<ReviewJob[]>(token, "/api/jobs", { signal }),
  });
  const jobOptions = (recentJobs.data ?? [])
    .filter((item) => ["complete", "partial"].includes(item.status))
    .slice(0, 30)
    .map((item) => ({
      value: String(item.id),
      label: `#${item.id} · ${item.repository_name ?? `项目 #${item.repository_id}`}${item.mr_iid > 0 ? ` · MR !${item.mr_iid}` : ""}`,
    }));

  function trial() {
    if (!preview?.job_id) return;
    const jobId = preview.job_id;
    const requestKey = createCommandId();
    modal.confirm({
      title: `用方案 #${schemeId} 试跑任务 #${jobId}`,
      content: "会调用模型并产生独立的试跑记录。当前 OCR 初审继续作为对照。",
      okText: "确认试跑",
      onOk: async () => {
        const current = await getAgentComparisons(token, jobId, null);
        if (current.unavailable_reason || current.current_source_attempt === null) {
          const error = current.unavailable_reason ?? "没有可用的 OCR 初审";
          action.mutate(async () => { throw new Error(error); });
          return;
        }
        if (current.current_source_attempt !== preview.attempt) {
          action.mutate(async () => { throw new Error("OCR 初审已更新，请重新预览"); });
          return;
        }
        try {
          const created = await createAgentComparison(token, jobId, {
            source_attempt: current.current_source_attempt, previous_id: current.previous_id,
            request_key: requestKey, trial_scheme_id: schemeId,
          });
          navigate(`/jobs/${jobId}?agent_comparison=${created.id}#job-agent-comparison`);
        } catch (error) {
          action.mutate(async () => { throw error; });
          throw error;
        }
      },
    });
  }

  return <Card size="small" className="agent-trial" title="预览与试跑" extra={<Tag color="blue" className="agent-trial-scheme-tag">方案 #{schemeId}</Tag>}>
    <div className="agent-trial-form">
      <label className="agent-trial-field">
        <span className="agent-trial-label">评审任务</span>
        <AutoComplete
          aria-label="评审任务编号"
          placeholder="选择最近任务或输入编号"
          value={jobText}
          options={jobOptions}
          filterOption={(input, option) =>
            (option?.label ?? "").toLowerCase().includes(input.toLowerCase()) ||
            (option?.value ?? "").includes(input.trim())
          }
          onChange={(value) => {
            setJobText(value);
            setCheckId(null);
          }}
          style={{ width: "100%" }}
        />
      </label>
      <div className="agent-trial-footer">
        <span className="agent-trial-hint">试跑前先核对命中范围</span>
        <Space wrap>
          <Button icon={<Play size={14} />} disabled={!job} loading={action.isPending} onClick={() => {
            if (job) action.mutate(async () => setCheckId(
              (await previewScheme(token, schemeId, job)).id,
            ));
          }}>预览命中范围</Button>
          {check.data?.status === "complete" && <Button type="primary"
            disabled={preview?.mcp_authorized === false} onClick={trial}>试跑此方案</Button>}
        </Space>
      </div>
    </div>
    {(check.data?.status === "queued" || check.data?.status === "running" || (checkId && check.isPending))
      && <p role="status">正在计算命中范围…</p>}
    {check.error && <Alert type="error" showIcon title={check.error.message} />}
    {check.data?.status === "failed" && <Alert type="error" showIcon title={preview?.message} />}
    {preview?.mcp_authorized === false && <Alert type="warning" showIcon
      title="此任务所属仓库尚未获得该 MCP 工具授权" />}
    {preview?.rows && <>
      <p>OCR 初审第 {preview.attempt} 次 · {preview.path_count} 个文本文件{(preview.path_count ?? 0) > preview.rows.length ? "（预览前 300 个）" : ""}</p>
      <Table size="small" rowKey="path" dataSource={preview.rows} tableLayout="fixed"
        pagination={{ pageSize: 8, showSizeChanger: false }} columns={[
          { title: "文件", dataIndex: "path" },
          { title: "命中的能力", render: (_, row) => {
            const capabilities = [
              ...(row.auto_context ? ["自动上下文"] : []),
              ...row.skills.map((skill) => `Skill · ${skill}`),
              ...row.files.map((file) => `补查 · ${file}`),
              ...(row.mcp ? [`MCP · ${row.mcp}`] : []),
            ];
            return capabilities.length ? <ul className="agent-trial-hits">
              {capabilities.map((item, index) => <li key={index}>{item}</li>)}
            </ul> : "无";
          } },
        ]} />
    </>}
    {trials.error && <Alert type="error" showIcon title={trials.error.message} />}
    {!!trials.data?.length && <Table size="small" rowKey="id" dataSource={trials.data}
      pagination={false} tableLayout="fixed" columns={[
        { title: "最近试跑", render: (_, row) => <Link
          to={`/jobs/${row.job_id}?agent_comparison=${row.id}#job-agent-comparison`}>
          任务 #{row.job_id} · Agent #{row.id}</Link> },
        { title: "状态", width: 80, render: (_, row) => <Status value={row.status} /> },
        { title: "入队时间", render: (_, row) => formatTime(row.created_at) },
      ]} />}
  </Card>;
}
