/** @description 评审工作区导航，切换列表时带上可共用的项目条件。 */
import { NavLink, useSearchParams } from "react-router-dom";

const links = [
  { path: "/jobs", title: "任务列表" },
  { path: "/findings", title: "评审发现" },
  { path: "/issues", title: "历史问题" },
  { path: "/events", title: "合并事件" },
];

/** 原生链接保留深链、浏览器返回和键盘操作。 */
export function ReviewNavigation() {
  const [params] = useSearchParams();
  const project = params.get("repository_id");
  return <nav className="review-navigation" aria-label="评审工作区">
    {links.map(({ path, title }) => {
      const next = new URLSearchParams();
      if (project) next.set("repository_id", project);
      if (path === "/issues") next.set("status", "all");
      return <NavLink key={path} to={{ pathname: path, search: next.toString() }} end>{title}</NavLink>;
    })}
  </nav>;
}
