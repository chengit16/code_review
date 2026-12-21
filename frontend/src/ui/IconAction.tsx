/** @description 为含义明确的图标操作提供可访问名称、悬停及键盘焦点提示。 */
import { Button, Tooltip } from "antd";
import type { ButtonProps } from "antd";
import type { ReactNode } from "react";

import "./icon-action.css";

/** 使用 Ant Design 按钮保留加载、禁用和键盘操作；禁用时仍可悬停查看原因。 */
export function IconAction({ label, hint = label, icon, ...button }: Omit<ButtonProps, "children" | "icon" | "aria-label" | "title"> & {
  /** 对辅助技术可读的操作名称。 */ label: string;
  /** 展示目标或禁用原因，默认使用操作名称。 */ hint?: string;
  /** 可独立表达动作的图标。 */ icon: ReactNode;
}) {
  return <Tooltip title={hint} trigger={["hover", "focus"]}>
    <span className={`icon-action${button.size === "small" ? " icon-action-small" : ""}`}>
      <Button {...button} aria-label={label} icon={<span aria-hidden="true">{icon}</span>} />
    </span>
  </Tooltip>;
}
