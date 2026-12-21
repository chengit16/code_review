/** @description 查看 GitLab 行内评论的独立结果和重试；飞书状态保持分离。 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "antd";
import { RotateCw } from "lucide-react";

import { apiRequest } from "../api/client";
import type { ReviewJobDetail } from "../api/types";
import { IconAction } from "../ui/IconAction";
import { ListExcerpt } from "../ui/ListControls";
import { ListTable } from "../ui/ListTable";
import { Status } from "../ui/Status";

/** 旧任务可主动准备评论，失败与不可定位结果逐条重试。 */
export function GitLabPublications({ token, job }: {
  /** 内存口令。 */ token: string;
  /** 已鉴权的任务详情。 */ job: ReviewJobDetail;
}) {
  const client = useQueryClient();
  const refresh = () => void client.invalidateQueries({ queryKey: ["job", String(job.id)] });
  const prepare = useMutation({ mutationFn: () => apiRequest(token, `/api/jobs/${job.id}/gitlab-publications/prepare`, { method: "POST" }), onSuccess: refresh });
  const retry = useMutation({ mutationFn: (id: number) => apiRequest(token, `/api/gitlab-publications/${id}/retry`, { method: "POST" }), onSuccess: refresh });
  const publications = job.publications ?? [];
  if (job.mr_iid < 1 || !["complete", "partial"].includes(job.status) || publications.length === 0) return null;
  return <section className="section"><div className="section-head"><h2>GitLab 行内评论</h2><Button disabled={prepare.isPending} onClick={() => prepare.mutate()}>重新准备发布</Button></div>{(prepare.error || retry.error) && <p role="alert" className="form-error">{(prepare.error || retry.error)?.message}</p>}<ListTable rowKey="id" tableLayout="fixed" dataSource={publications} pagination={false} scroll={{ x: 650 }} locale={{ emptyText: "暂无行内发布记录" }} columns={[
    { title: "发现", key: "finding", width: "14%", render: (_, item) => `#${item.comment_index + 1}` },
    { title: "尝试", key: "attempt", width: "14%", render: (_, item) => `第 ${item.attempt_number} 次` },
    { title: "状态", key: "status", width: "16%", render: (_, item) => <Status value={item.status} /> },
    { title: "诊断", key: "error", width: "44%", render: (_, item) => <ListExcerpt text={item.error} /> },
    { title: "操作", key: "action", width: 72, render: (_, item) => ["failed", "skipped"].includes(item.status) && <div className="table-icon-actions"><IconAction className="table-icon-btn" label={`重试行内评论 ${item.id}`} hint="重试发布" type="text" size="small" icon={<RotateCw size={15} />} disabled={retry.isPending} onClick={() => retry.mutate(item.id)} /></div> },
  ]} /></section>;
}
