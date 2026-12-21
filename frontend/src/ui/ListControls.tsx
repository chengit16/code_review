/** @description 通用列表导航、筛选与时间展示；不决定业务状态口径，不读取密钥或执行业务命令。 */
import { Button, Input, Popover, Select, Tag } from "antd";
import { Search } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import type { SelectFieldProps } from "./SelectField";
import { formatTime } from "./format";

/** 状态数量来自调用方的全范围查询；缺失数量保持未知而非零。 */
export function ListStatusNav({ value, labels, counts, onChange, disabled, label = "列表状态" }: {
  /** 当前 URL 状态；all 表示普通全部范围。 */ value: string;
  /** 本业务独立状态名称。 */ labels: Record<string, string>;
  /** 查询成功后的全范围分面；未提供表示未知，字典内省略状态表示零。 */ counts?: Record<string, number>;
  /** 由父页同步 URL 并重置分页。 */ onChange: (value: string) => void;
  /** 写入确认或范围冻结时禁止变化。 */ disabled?: boolean;
  /** 导航的可访问名称。 */ label?: string;
}) {
  return <nav className="list-status-nav" aria-label={label}>{Object.entries(labels).map(([key, text]) => {
    const active = value === key;
    return <Button
      key={key}
      type="text"
      className={`list-status-nav-btn${active ? " is-active" : ""}`}
      aria-pressed={active}
      disabled={disabled}
      onClick={() => onChange(key)}
    >{text} <span className="list-status-count">{counts ? counts[key] ?? 0 : "—"}</span>
    </Button>;
  })}</nav>;
}

/** 筛选使用占位和选项表达含义，保留辅助技术名称；隐藏字段仅用于当前表单提交。 */
export function ListSelect({ label, value, onValueChange, options, name, required, disabled, placeholder, className }: SelectFieldProps) {
  return <div className={`list-select ${className ?? ""}`}>
    <Select aria-label={label} value={value || undefined} onChange={onValueChange}
      options={options.map((option) => ({ ...option, label: option.label === "全部" ? `全部${label}` : option.label }))} virtual={false} disabled={disabled} placeholder={placeholder ?? label} />
    {name && <input type="hidden" name={name} value={value} required={required} />}
  </div>;
}

/** 文本输入只在提交后参与查询；开启 compact 时为一体化即时筛选输入框（无外挂按钮）。 */
export function ListSearch({ label, value, onSearch, disabled, placeholder, compact = false }: {
  /** 搜索可访问名称；没有单独占位提示时也用于输入提示。 */ label: string;
  /** 已生效的 URL 查询值。 */ value: string;
  /** 提交裁剪后的搜索条件。 */ onSearch: (value: string) => void;
  /** 确认期间锁定输入。 */ disabled?: boolean;
  /** 搜索范围提示。 */ placeholder?: string;
  /** 紧凑一体化模式：隐藏独立搜索按钮，支持一键清空与即时更新。 */ compact?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  return <form className={compact ? "list-search list-search-compact" : "list-search"} onSubmit={(event) => { event.preventDefault(); onSearch(draft.trim()); }}>
    <Input
      aria-label={label}
      value={draft}
      maxLength={200}
      allowClear={compact}
      placeholder={placeholder ?? label}
      prefix={<Search size={15} aria-hidden="true" />}
      disabled={disabled}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        if (compact) onSearch(next.trim());
      }}
    />
    {!compact && <Button htmlType="submit" disabled={disabled}>搜索</Button>}
  </form>;
}

/** 已生效条件始终可见；清除只修改调用方指定的命名空间。 */
export function ListConditions({ items, onClear, disabled = false }: {
  /** 非空的已生效条件及中文名称。 */ items: { key: string; label: string; value: string }[];
  /** 清除单一条件，由页面维护 URL。 */ onClear: (key: string) => void;
  /** 写操作期间不允许切换查询范围。 */ disabled?: boolean;
}) {
  return <div className="list-conditions">{items.filter((item) => item.value && item.value !== "all").map((item) =>
    <Tag key={item.key} closable={{ disabled, "aria-label": `清除${item.label}筛选` }} onClose={() => onClear(item.key)}>{item.label}：{item.value}</Tag>)}</div>;
}

/** 使用设备本地时区；跨年显示年份，触控与键盘可读取完整时间及时区。 */
export function ListTime({ value }: { /** SQLite 持久化时间；缺失不补零。 */ value: string | null | undefined }) {
  if (!value) return <>—</>;
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return <>{value}</>;
  const full = `${formatTime(value)} · ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
  const short = date.toLocaleString("zh-CN", { ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}), month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  return <Popover content={full} trigger={["click", "hover", "focus"]}><button type="button" className="list-time" aria-label={full}><time dateTime={date.toISOString()}>{short}</time></button></Popover>;
}

/** 长正文默认只显示短摘要；完整证据通过明确入口按需展开。 */
export function ListExcerpt({ text, limit = 90 }: { /** 已脱敏的可见正文。 */ text: string | null | undefined; /** 摘要字符数。 */ limit?: number }) {
  if (!text) return <>—</>;
  return text.length <= limit ? <span className="list-excerpt">{text}</span> : <details className="list-excerpt"><summary>{text.slice(0, limit)}… <span>展开全文</span></summary><p>{text}</p></details>;
}

/** 所有筛选直接呈现于同一工具栏，不折叠条件，也不控制业务表单状态。 */
export function ListToolbar({ children, advanced }: { /** 常用筛选。 */ children: ReactNode; /** 补充筛选，沿用参数名但同样直接显示。 */ advanced?: ReactNode }) {
  return <div className="list-toolbar">{children}{advanced}</div>;
}
