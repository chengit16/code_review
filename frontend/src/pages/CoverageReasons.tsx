/** @description 展示 OCR 覆盖失败和豁免的安全原因字段，不回显原始模型内容。 */
import type { ReviewJobDetail } from "../api/types";
import { ListExcerpt } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";

interface Item { item_id?: string; path?: string; classification?: string; reason?: string; message?: string }

function project(items: unknown[]): Item[] {
  return items.map((value) => {
    if (!value || typeof value !== "object") return {};
    const raw = value as Record<string, unknown>;
    return Object.fromEntries(["item_id", "path", "classification", "reason", "message"]
      .filter((key) => typeof raw[key] === "string")
      .map((key) => [key, String(raw[key]).slice(0, 500)])) as Item;
  });
}

/** 分类和原因来自 OCR manifest；缺失时明确标为未提供。 */
export function CoverageReasons({ job, embedded = false }: {
  /** 已鉴权的任务详情。 */ job: ReviewJobDetail;
  /** 部分完成时并入补审资格区，避免在预算和历史后重复查找。 */ embedded?: boolean;
}) {
  const coverage = job.result?.manifest?.coverage;
  const groups = [{ label: "失败文件", items: project(coverage?.failed ?? []) }, { label: "豁免文件", items: project(coverage?.waived ?? []) }];
  if (groups.every((group) => !group.items.length)) return null;
  return <section className={embedded ? "recovery-files" : "section"} aria-label="失败与豁免原因">
    {!embedded && <div className="section-head"><h2>失败与豁免原因</h2></div>}
    {groups.map((group) => group.items.length > 0 && <div key={group.label}><h3>{group.label}</h3><ListTable rowKey="key" dataSource={group.items.map((item, index) => ({ ...item, key: index }))} pagination={false} scroll={{ x: 360 }} columns={[
    { title: "文件或项", key: "path", render: (_, item) => <ListExcerpt text={item.path ?? item.item_id ?? "未提供"} /> },
    { title: "分类", key: "classification", render: (_, item) => item.classification ?? "未提供" },
    { title: "原因", key: "reason", render: (_, item) => <ListExcerpt text={item.reason ?? item.message ?? "未提供"} /> },
  ]} /></div>)}</section>;
}
