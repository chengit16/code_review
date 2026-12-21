/** @description 依次展示文件覆盖、补审资格和失败文件；诊断证据按需展开。 */
import { Collapse } from "antd";

import type { ReviewJobDetail } from "../api/types";
import { CoverageReasons } from "./CoverageReasons";
import { ReviewFailureAnalysis } from "./ReviewFailureAnalysis";
import { ReviewRecoveryPanel } from "./ReviewRecoveryPanel";

/** 覆盖摘要单独排列，窄屏可先看费用与投递。 */
export function JobCoverage({ job }: { /** 当前任务完整事实。 */ job: ReviewJobDetail }) {
  const coverage = job.result?.manifest?.coverage;
  const excluded = job.result?.preview?.files.filter((file) => !file.will_review).length ?? 0;
  return <section className="section detail-insight-card job-coverage-card">
    <div className="section-head"><h2>{job.effective_document ? "初审覆盖情况" : "覆盖情况"}</h2></div>
    {coverage ? <div className="coverage-grid"><div><span>选中文件</span><strong>{coverage.selected.length}</strong></div><div><span>完成 / 复用</span><strong>{coverage.completed.length + coverage.reused.length}</strong></div><div><span>失败</span><strong>{coverage.failed.length}</strong></div><div><span>豁免</span><strong>{coverage.waived.length}</strong></div></div> : <p className="empty-inline">尚无 OCR 覆盖结果</p>}
    {job.result?.preview && <p className="coverage-note">范围预览：{job.result.preview.reviewable_count} 个可审查文件{excluded > 0 ? ` · 排除 ${excluded} 个` : ""}</p>}
  </section>;
}

/** 保留失败和豁免的真实分类与原有补审操作。 */
export function JobDiagnosticSections({ token, job, canEdit }: {
  /** 内存管理会话。 */ token: string;
  /** 当前任务完整事实。 */ job: ReviewJobDetail;
  /** 控制管理动作显示；后端仍负责授权。 */ canEdit: boolean;
}) {
  return <section className="job-recovery-details" aria-label="执行与恢复">
        {job.status === "partial" ? <div className="section detail-insight-card"><ReviewRecoveryPanel token={token} job={job} canEdit={canEdit}><CoverageReasons job={job} embedded /></ReviewRecoveryPanel></div>
          : <><CoverageReasons job={job} /><ReviewRecoveryPanel token={token} job={job} canEdit={canEdit} /></>}
        {["partial", "failed"].includes(job.status) && <Collapse items={[{ key: "diagnostics", label: "初审失败诊断", children: <ReviewFailureAnalysis analysis={job.failure_analysis} importedAt={job.failure_analysis_imported_at} /> }]} />}
  </section>;
}
