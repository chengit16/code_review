/** @description 发现正文安全 Markdown 与旧编号兼容；不执行 HTML、不加载远程图片或改写持久化事实。 */
import { Button } from "antd";
import { ChevronDown, ChevronUp } from "lucide-react";
import { isValidElement } from "react";
import type { ReactNode } from "react";
import Markdown from "react-markdown";

import { FindingCodeBlock } from "./FindingCodeBlock";
import { presentFindingContent } from "./findingContent";
import type { FindingContentSection } from "./findingContent";
import { maskFindingLiterals, splitFindingBlocks } from "./findingLists";
import "../styles/findings.css";

function safeLink(url: string): string {
  return /^(?:https?:\/\/|\/(?!\/)|#)/i.test(url) ? url : "";
}

function MarkdownCode({ children }: { children?: ReactNode }) {
  if (!isValidElement<{ children?: string; className?: string }>(children)) return <pre>{children}</pre>;
  const value = children.props.children;
  if (typeof value !== "string") return <pre>{children}</pre>;
  // Markdown 渲染器在每个代码节点末尾附加一个换行；只移除此分隔符，保留代码本身的空行和缩进。
  const code = value.endsWith("\n") ? value.slice(0, -1) : value;
  const language = children.props.className?.replace(/^language-/, "") ?? "";
  return <FindingCodeBlock key={`${language}:${code}`} content={code} language={language} />;
}

function FindingMarkdown({ content }: { content: string }) {
  return <Markdown urlTransform={safeLink} components={{
    pre: MarkdownCode,
    a: ({ href, children }) => href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
    img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : "[图片]"}</span>,
    ol: ({ children, start }) => <ol className="finding-ordered-list finding-markdown-list" start={start}>{children}</ol>,
    ul: ({ children }) => <ul className="finding-markdown-list">{children}</ul>,
  }}>{content}</Markdown>;
}

function FindingParagraph({ content }: { content: string }) {
  // 明确的 Markdown 块保持整体结构；旧中文和行内编号仍走既有兼容分项，不重排代码或嵌套列表。
  const hasMarkdownBlocks = /^\s*(?:[-*+] |#{1,6} |>| {2,}\d+[.)] )/m.test(maskFindingLiterals(content));
  if (hasMarkdownBlocks) return <div className="finding-text-blocks"><FindingMarkdown content={content} /></div>;
  return <div className="finding-text-blocks">{splitFindingBlocks(content).map((block, index) => block.kind === "list"
    ? <ol key={index} className="finding-ordered-list">{block.items.map((item, itemIndex) => <li key={itemIndex}>
      <span className="finding-list-marker" aria-hidden="true">{item.marker}</span><div><FindingMarkdown content={item.content} /></div>
    </li>)}</ol> : <FindingMarkdown key={index} content={block.content} />)}</div>;
}

/** 共用安全正文渲染，可按已识别的段落单独展示结论与代码依据。 */
export function FindingSections({ sections, numbered = true, heading: Heading = "h3" }: {
  /** 只读整理后的正文片段。 */ sections: FindingContentSection[];
  /** 现有发现卡保留编号，紧凑的证据抽屉只显示段落标题。 */ numbered?: boolean;
  /** 段落在所在页面中的标题层级。 */ heading?: "h3" | "h4";
}) {
  let sectionNumber = 0;
  return <div className="finding-description">{sections.map((section, index) => {
    const tone = section.label === "实际后果" ? "consequence" : section.label === "修复建议" ? "suggestion" : "plain";
    return section.label ? <div className="finding-description-section" data-tone={tone} key={index}>
      <Heading>{numbered && <span className="finding-section-number" aria-hidden="true">{String(++sectionNumber).padStart(2, "0")}</span>}{section.label}</Heading>
      <FindingParagraph content={section.content} />
    </div> : <div className="finding-description-plain" key={index}><FindingParagraph content={section.content} /></div>;
  })}</div>;
}

const PRIMARY_SECTION_LABELS = new Set<string | null>([null, "问题描述", "修复建议"]);

function splitCompactSections(sections: FindingContentSection[]) {
  const hasLead = sections.some((section) => section.label === null || section.label === "问题描述");
  if (!hasLead) return { primary: sections, secondary: [] as FindingContentSection[] };
  const primary = sections.filter((section) => PRIMARY_SECTION_LABELS.has(section.label));
  const secondary = sections.filter((section) => !PRIMARY_SECTION_LABELS.has(section.label));
  return { primary, secondary };
}

/** 判断发现正文是否包含可在紧凑视图中按需展开的触发条件、代码依据或实际后果等段落。 */
export function hasExpandableFindingSections(content: string): boolean {
  return splitCompactSections(presentFindingContent(content)).secondary.length > 0;
}

/** 旧正文归问题描述，明确建议归修复建议；安全呈现格式且不写回模型原文。 */
export function FindingDescription({ content, compact = false, onToggleExpand, expandDisabled = false }: {
  /** 原始 OCR 描述；HTML 仍作为文本，图片不发起请求，链接只允许安全协议。 */ content: string;
  /** 紧凑模式下优先展示问题描述与修复建议，其余依据按需展开。 */ compact?: boolean;
  /** 切换单条发现的详细依据展开状态；未传入时保持全量展示。 */ onToggleExpand?: () => void;
  /** 保存反馈期间禁用展开切换，避免与提交状态冲突。 */ expandDisabled?: boolean;
}) {
  const sections = presentFindingContent(content);
  const { primary, secondary } = splitCompactSections(sections);
  const canToggle = Boolean(onToggleExpand && secondary.length > 0);
  if (!canToggle) return <FindingSections sections={sections} />;
  const visibleSections = compact ? primary : sections;
  const secondaryNames = secondary.map((item) => item.label).filter((label): label is string => Boolean(label));
  const toggleLabel = compact
    ? `展开${secondaryNames.slice(0, 2).join("与")}${secondaryNames.length > 2 ? `等 ${secondaryNames.length} 项依据` : ""}`
    : "收起详细依据";
  return <div className="finding-description-wrap">
    <FindingSections sections={visibleSections} numbered={!compact} />
    <div className="finding-expand-row">
      <Button type="link" size="small" className="finding-expand-btn" disabled={expandDisabled}
        aria-expanded={!compact}
        icon={compact ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        onClick={onToggleExpand}>{toggleLabel}</Button>
    </div>
  </div>;
}
