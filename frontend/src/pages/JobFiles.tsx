/** @description 展示持久化变更统计与评审范围，不读取或展示完整代码 Diff。 */

import { Tag } from "antd";

import type { ReviewJobDetail } from "../api/types";
import { ListExcerpt } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";

/** 历史任务没有变更统计时，仍展示 OCR 预览中的文件。 */
export function JobFiles({ job }: { /** 已鉴权的任务详情。 */ job: ReviewJobDetail }) {
  let raw: unknown = [];
  let unreadable = false;
  try { raw = job.changed_files ? JSON.parse(job.changed_files) : []; } catch { unreadable = true; }
  const files: { path: string; added?: number; deleted?: number }[] = Array.isArray(raw)
    ? raw.filter((item): item is { path: string; added?: number; deleted?: number } => typeof item === "object" && item !== null && typeof item.path === "string") : [];
  const preview = job.result?.preview?.files ?? [];
  const paths = [...new Set([...files.map((f) => f.path), ...preview.map((f) => f.path)])];
  return <section className="section job-files-section job-detail-card"><div className="section-head"><h2>变更文件</h2><span>{paths.length} 个文件</span></div>{unreadable && <p className="attention-note">变更统计格式不可用，仅展示已保存的范围预览。</p>}<ListTable rowKey="path" dataSource={paths.map((path) => ({ path, stats: files.find((file) => file.path === path), scope: preview.find((file) => file.path === path) }))} pagination={false} scroll={{ x: 650 }} locale={{ emptyText: "尚无变更文件记录" }} columns={[
    { title: "文件", key: "path", render: (_, item) => <span className="mono job-file-path" title={item.path}>{item.path.split("/").map((segment, index, parts) => <span key={`${index}-${segment}`}>{segment}{index < parts.length - 1 && <>/<wbr /></>}</span>)}</span> },
    { title: "新增", key: "added", width: 96, render: (_, item) => item.stats?.added != null ? <span className="file-stat file-stat--added">+{item.stats.added}</span> : <span className="file-stat">未知</span> },
    { title: "删除", key: "deleted", width: 96, render: (_, item) => item.stats?.deleted != null ? <span className="file-stat file-stat--deleted">-{item.stats.deleted}</span> : <span className="file-stat">未知</span> },
    { title: "评审范围", key: "scope", width: 140, render: (_, item) => <>{item.scope ? (item.scope.will_review ? <Tag color="green">纳入</Tag> : <Tag color="orange">排除</Tag>) : <Tag>未记录</Tag>}{item.scope && !item.scope.will_review && <span className="list-secondary"><ListExcerpt text={item.scope.exclude_reason} /></span>}</> },
  ]} /></section>;
}
