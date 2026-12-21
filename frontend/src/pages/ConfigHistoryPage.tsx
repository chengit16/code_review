/** @description 配置全历史查询与安全恢复；筛选分页由 URL 管理，密文不进入差异展示。 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Drawer, Grid, Tag } from "antd";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiRequest } from "../api/client";
import { searchConfigHistory, restoreConfigRevision } from "../api/configHistory";
import type { ConfigRevision as Revision } from "../api/configHistory";
import { ListConditions, ListSelect, ListTime, ListToolbar } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { PageHeader } from "../ui/PageHeader";
import { Pagination } from "../ui/Pagination";
import { QueryState } from "../ui/QueryState";
import { ListDateRange } from "../ui/ListDateRange";
import { localDateInput } from "../ui/listDates";


const kinds = [
  { value: "repository", label: "项目配置", path: "/api/repositories" },
  { value: "notification_target", label: "飞书配置", path: "/api/notification-targets" },
  { value: "model_profile", label: "评审模型", path: "/api/model-profiles" },
];
const actions: Record<string, string> = { baseline: "初始版本", created: "新增", updated: "修改", deleted: "删除" };
const primaryFields = ["name", "project_id", "target_branches", "target_branch", "enabled"];
const fieldLabels: Record<string, string> = {
  name: "名称", project_id: "项目 ID", gitlab_url: "GitLab 地址", remote_url: "仓库克隆地址",
  path_with_namespace: "项目路径", target_branch: "目标分支", target_branches: "目标分支",
  enabled: "启用状态", auth_kind: "认证方式", webhook_id: "Webhook ID", webhook_secret: "Webhook 密钥",
  gitlab_token_ciphertext: "GitLab Token", feishu_target_id: "飞书通道", feishu_webhook: "仓库飞书地址",
  enable_merge_requests: "接收 MR", enable_default_branch_pushes: "接收默认分支 Push",
  webhook_ciphertext: "飞书地址", signing_secret_ciphertext: "签名密钥", provider: "服务商",
  model: "模型", base_url: "接口地址", api_key_ciphertext: "API Key", reasoning_effort: "推理强度",
  price_currency: "计费币种", input_price_per_million: "输入单价", output_price_per_million: "输出单价",
};

/** 恢复目标包含冻结的类型和版本；更换列表条件不会改变确认的对象。 */
export function ConfigHistoryPage({ token }: { /** 内存中的管理口令。 */ token: string }) {
  const [params, setParams] = useSearchParams();
  const kind = kinds.find((item) => item.value === params.get("kind"))?.value ?? "repository";
  const object = params.get("object_id") ?? "all";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = [25, 50, 100].includes(Number(params.get("page_size"))) ? Number(params.get("page_size")) : 25;
  const query = new URLSearchParams({ kind, page: String(page), page_size: String(pageSize) });
  for (const key of ["object_id", "action", "since", "until"]) if (params.get(key)) query.set(key, params.get(key) ?? "");
  const [feedback, setFeedback] = useState("");
  const [dateError, setDateError] = useState("");
  const wide = Grid.useBreakpoint().xl;
  const [selected, setSelected] = useState<number | null>(null);
  const client = useQueryClient();
  const { modal } = App.useApp();
  const objects = useQuery({ queryKey: ["history-objects", kind], queryFn: ({ signal }) => apiRequest<{ id: number; name: string }[]>(token, kinds.find((item) => item.value === kind)?.path ?? kinds[0].path, { signal }) });
  const history = useQuery({ queryKey: ["config-history", query.toString()], queryFn: ({ signal }) => searchConfigHistory(token, query, signal) });
  const restore = useMutation({
    mutationFn: (target: { kind: string; revision: Revision }) => restoreConfigRevision(token, target.kind, target.revision.object_id, target.revision.id),
    onSuccess: () => { setFeedback("配置内容已恢复，请重新核对外部连接"); void client.invalidateQueries(); },
  });
  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value); else next.delete(key);
    if (key !== "page") next.delete("page");
    if (key === "kind") next.delete("object_id");
    setSelected(null); setFeedback(""); setParams(next);
  }
  const detail = history.data?.items.find((revision) => revision.id === selected) ?? (wide ? history.data?.items[0] : undefined);
  const selectedObject = detail && objects.data?.find((item) => item.id === detail.object_id);
  const canRestore = Boolean(detail?.restorable && objects.isSuccess && selectedObject && !history.isError);
  const detailTitle = detail ? `版本 #${detail.id} · ${selectedObject?.name ?? `对象 #${detail.object_id}`}` : "变更差异";
  function confirmRestore(revision: Revision) {
    modal.confirm({
      title: `恢复“${selectedObject?.name ?? `对象 #${revision.object_id}`}”到版本 #${revision.id}？`,
      content: "恢复会生成新版本。之后请核对凭据并重新验证连接。",
      okText: "确认恢复", cancelText: "取消",
      onOk: async () => { await restore.mutateAsync({ kind, revision }); },
    });
  }
  const detailContent = detail && <>
    <RevisionDiff key={detail.id} detail={detail} />
    {detail.restorable && <div className="history-restore">
      <span className="list-secondary">{!objects.isSuccess ? "对象状态待确认" : !selectedObject ? "对象已删除" : "恢复会生成新版本，随后需重新验证连接。"}</span>
      <Button disabled={!canRestore || restore.isPending} onClick={() => confirmRestore(detail)}>核对并恢复</Button>
    </div>}
  </>;
  return <div className="page"><PageHeader title="配置历史" actions={<Link to="/operations">返回运行监控</Link>} />
    <section className="list-surface">
      <ListToolbar advanced={<>
        <ListSelect label="变更动作" value={params.get("action") ?? "all"} onValueChange={(value) => update("action", value)} disabled={restore.isPending} options={[{ value: "all", label: "全部动作" }, ...Object.entries(actions).map(([value, label]) => ({ value, label }))]} />
        <ListDateRange since={params.get("since") ?? ""} until={params.get("until") ?? ""} disabled={restore.isPending} onChange={({ since, until }) => {
          if (since && until && since > until) { setDateError("创建日期起始不能晚于结束"); return; }
          const next = new URLSearchParams(params); next.delete("page");
          for (const [key, value] of [["since", since], ["until", until]]) { if (value) next.set(key, value); else next.delete(key); }
          setDateError(""); setSelected(null); setFeedback(""); setParams(next);
        }} />
      </>}>
        <ListSelect label="配置类型" value={kind} onValueChange={(value) => update("kind", value)} disabled={restore.isPending} options={kinds} />
        <ListSelect label="对象" value={object} onValueChange={(value) => update("object_id", value)} disabled={restore.isPending} options={[{ value: "all", label: "全部对象" }, ...(objects.data ?? []).map((item) => ({ value: String(item.id), label: item.name })), ...(object !== "all" && !objects.data?.some((item) => String(item.id) === object) ? [{ value: object, label: `历史对象 #${object}` }] : [])]} />
        <Button disabled={restore.isPending} onClick={() => { setSelected(null); setFeedback(""); setDateError(""); setParams(new URLSearchParams({ kind })); }}>重置</Button>
      </ListToolbar>
      <ListConditions disabled={restore.isPending} items={[{ key: "action", label: "动作", value: actions[params.get("action") ?? ""] ?? "" }, { key: "since", label: "起始", value: localDateInput(params.get("since")) }, { key: "until", label: "结束", value: localDateInput(params.get("until")) }]} onClear={(key) => update(key, "")} />
      {dateError && <p role="alert">{dateError}</p>}{feedback && <p role="status">{feedback}</p>}
      <QueryState loading={history.isLoading} error={history.error || objects.error || restore.error} onRetry={() => { void history.refetch(); void objects.refetch(); }} />
      <div className={wide ? "review-split history-split" : undefined}>
        <div className="review-records">
          <ListTable tableLayout="fixed" onOpenRow={(revision) => setSelected(revision.id)} rowLabel={(revision) => `查看版本 ${revision.id}`} rowKey="id"
            rowClassName={(revision) => revision.id === detail?.id ? "review-selected-row" : ""}
            dataSource={history.data?.items ?? []} loading={history.isFetching} pagination={false}
            scroll={{ x: wide ? 355 : 525 }} locale={{ emptyText: history.error ? "无法读取配置历史" : "暂无配置版本" }}
            columns={[
              { title: "版本 / 对象", key: "object", width: "48%", render: (_, revision) => <>
                <Button size="small" type="link" onClick={(event) => { event.stopPropagation(); setSelected(revision.id); }}>#{revision.id} {objects.data?.find((item) => item.id === revision.object_id)?.name ?? `对象 #${revision.object_id} · ${objects.isSuccess ? "已删除" : "名称待确认"}`}</Button>
                <span className="list-secondary">{actions[revision.action] ?? revision.action} · {revision.changes.length} 个字段</span>
              </> },
              { title: "操作人", dataIndex: "actor", key: "actor", width: "24%" },
              { title: "记录时间", dataIndex: "created_at", key: "time", width: "28%", render: (value: string) => <ListTime value={value} /> },
            ]} />
          <Pagination label="配置历史分页" page={page} pageSize={pageSize} total={history.error ? undefined : history.data?.total} disabled={history.isFetching || !!history.error || restore.isPending} onPage={(value) => update("page", String(value))} onPageSize={(value) => update("page_size", String(value))} />
        </div>
        {wide && <section className="review-evidence"><div className="section-head"><h2>{detailTitle}</h2></div>{detailContent ?? <p className="list-secondary">选择版本查看差异</p>}</section>}
      </div>
    </section>
    {!wide && <Drawer open={Boolean(detail)} size={520} title={detailTitle} onClose={() => setSelected(null)} destroyOnHidden>{detailContent}</Drawer>}
  </div>;
}

function RevisionDiff({ detail }: { detail: Revision }) {
  const [expanded, setExpanded] = useState(false);
  const hasBranchList = detail.changes.some(({ field }) => field === "target_branches");
  const priority = (field: string) => {
    // 同一版本包含新旧分支字段时，首屏以当前的分支列表为准。
    if (field === "target_branch" && hasBranchList) return primaryFields.length;
    const index = primaryFields.indexOf(field);
    return index < 0 ? primaryFields.length : index;
  };
  const ordered = [...detail.changes].sort((left, right) => priority(left.field) - priority(right.field));
  const hiddenCount = Math.max(0, ordered.length - 4);
  return <>
    <ListTable className="history-diff" rowKey="field" size="small" tableLayout="fixed" pagination={false}
      dataSource={expanded ? ordered : ordered.slice(0, 4)}
      locale={{ emptyText: "没有字段变更" }} columns={[
        { title: "字段", dataIndex: "field", width: "31%", render: (field: string) =>
          field === "target_branch" && hasBranchList ? "目标分支（旧字段）" : fieldLabels[field] ?? field },
        { title: "变更前", key: "before", width: "34.5%", render: (_, field) => <span className="history-value">{field.secret ? "已隐藏" : displayValue(field.before)}</span> },
        { title: "变更后", key: "after", width: "34.5%", render: (_, field) => <span className="history-value">{field.secret ? <Tag>凭据已变更，明文不回显</Tag> : displayValue(field.after)}</span> },
      ]} />
    {hiddenCount > 0 && <Button className="history-expand" type="link" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? "收起其余字段" : `展开其余 ${hiddenCount} 个字段`}</Button>}
  </>;
}

function displayValue(value: unknown): string {
  if (value == null) return "未设置";
  if (typeof value === "boolean") return value ? "已启用" : "已关闭";
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value.join("、") || "无";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
