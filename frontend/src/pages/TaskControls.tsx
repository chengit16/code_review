/** @description 任务停止命令；停止确认与评审结论由服务端决定。 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Square } from "lucide-react";

import { apiRequest } from "../api/client";

/** 排队取消立即生效，运行任务等待 Worker 确认。 */
export function TaskStop({ token, id, status, stopping }: {
  /** 内存中的口令。 */ token: string;
  /** 任务标识。 */ id: number;
  /** 服务端状态。 */ status: string;
  /** 停止请求是否已持久化。 */ stopping: boolean;
}) {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => apiRequest(token, `/api/jobs/${id}/cancel`, { method: "POST" }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ["job"] }); void client.invalidateQueries({ queryKey: ["jobs"] }); void client.invalidateQueries({ queryKey: ["overview"] }); },
  });
  if (!["queued", "running"].includes(status)) return null;
  return <div className="detail-line"><button className="button button-secondary" disabled={stopping || mutation.isPending} onClick={() => { if (window.confirm(`停止任务 #${id}？已发生的模型调用可能仍产生费用。`)) mutation.mutate(); }}><Square size={16} />{stopping ? "正在停止" : status === "queued" ? "取消任务" : "停止评审"}</button>{mutation.error && <p role="alert">{mutation.error.message}</p>}</div>;
}
