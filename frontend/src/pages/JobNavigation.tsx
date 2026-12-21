/** @description 任务详情的连续导航，沿用列表筛选并处理首尾、加载与失败，不执行写操作。 */

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { getTaskNeighbors } from "../api/tasks";
import { IconAction } from "../ui/IconAction";

/** 按服务端降序列表切换任务，只读用户也可使用；返回列表保留来源页码。 */
export function JobNavigation({ token, id, back, source }: {
  /** 仅随同源请求发送的内存口令。 */ token: string;
  /** 当前任务编号，查询键随任务切换隔离旧响应。 */ id: number;
  /** 列表来源地址，包含生效的筛选与分页；直接访问时为 /jobs。 */ back: string;
  /** 从评审发现、历史问题或事件进入时的返回位置。 */ source?: string;
}) {
  const navigate = useNavigate();
  const search = back.startsWith("/jobs?") ? back.slice("/jobs?".length) : "";
  const query = useQuery({
    queryKey: ["job-neighbors", id, search],
    queryFn: ({ signal }) => getTaskNeighbors(token, id, new URLSearchParams(search), signal),
    // Worker 会改变筛选命中，定时刷新邻项；失败时不沿用上次的导航目标。
    refetchInterval: 5000,
    enabled: Number.isSafeInteger(id) && id > 0,
  });
  function handleNavigate(nextId: number | null | undefined) {
    if (nextId != null) navigate(`/jobs/${nextId}${search ? `?${search}` : ""}`, { state: { back, reviewBack: source } });
  }
  const previousId = query.data?.previous_id;
  const nextId = query.data?.next_id;
  const unavailable = query.isLoading ? "正在查找相邻任务" : query.isError ? "相邻任务加载失败" : undefined;

  return <div className="job-navigation">
    <div className="job-navigation-row">
      <Link className="back-link" to={source ?? back}><ArrowLeft size={16} aria-hidden="true" />{source?.startsWith("/findings") ? "返回评审发现" : source?.startsWith("/issues") ? "返回历史问题" : source?.startsWith("/events") ? "返回合并事件" : source ? "返回项目总览" : "返回任务列表"}</Link>
      <nav className="job-navigation-actions" aria-label="相邻任务" aria-busy={query.isLoading}>
        <IconAction label="上一条" hint={unavailable ?? (previousId == null ? "已到第一条" : `上一条任务 #${previousId}`)} icon={<ChevronLeft size={17} />} disabled={Boolean(unavailable) || previousId == null} onClick={() => handleNavigate(previousId)} />
        <IconAction label="下一条" hint={unavailable ?? (nextId == null ? "已到最后一条" : `下一条任务 #${nextId}`)} icon={<ChevronRight size={17} />} disabled={Boolean(unavailable) || nextId == null} onClick={() => handleNavigate(nextId)} />
      </nav>
    </div>
    {query.isLoading && <span className="job-navigation-status" role="status">正在查找相邻任务…</span>}
    {query.error && <div className="job-navigation-error" role="alert"><span>相邻任务加载失败：{query.error.message}</span><IconAction label="重新加载相邻任务" icon={<RefreshCw size={16} />} loading={query.isFetching} onClick={() => void query.refetch()} /></div>}
  </div>;
}
