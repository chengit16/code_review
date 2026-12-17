'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import { CopyButton } from './copy-button';

interface ParsedSection {
  label: string | null;
  content: string;
}

const KNOWN_SECTION_LABELS = [
  '问题描述',
  '触发条件',
  '代码依据',
  '问题依据',
  '实际后果',
  '影响范围',
  '修复建议',
  '改进建议',
] as const;

const PRIMARY_LABELS = new Set<string | null>([null, '问题描述', '修复建议']);

function parseFindingSections(raw: string): ParsedSection[] {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const labelPattern = new RegExp(
    `(?:^|\\n)(?:#{1,4}\\s*|\\*\\*)?(${KNOWN_SECTION_LABELS.join('|')})(?:\\*\\*)?[：:]\\s*`,
    'g',
  );
  const matches = Array.from(normalized.matchAll(labelPattern));
  if (matches.length === 0) {
    return [{ label: null, content: normalized }];
  }

  const sections: ParsedSection[] = [];
  const firstMatch = matches[0];
  if (firstMatch && (firstMatch.index ?? 0) > 0) {
    const lead = normalized.slice(0, firstMatch.index).trim();
    if (lead) sections.push({ label: '问题描述', content: lead });
  }

  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    if (!current || current.index === undefined) continue;
    const next = matches[i + 1];
    const start = current.index + current[0].length;
    const end = next?.index ?? normalized.length;
    const label = current[1] ?? null;
    const body = normalized.slice(start, end).trim();
    if (body) {
      sections.push({
        label: label === '改进建议' ? '修复建议' : label,
        content: body,
      });
    }
  }
  return sections;
}

interface ContentBlock {
  kind: 'text' | 'code';
  content: string;
  language?: string;
}

function splitCodeBlocks(text: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let cursor = 0;
  for (const match of text.matchAll(fenceRe)) {
    const idx = match.index ?? 0;
    if (idx > cursor) {
      const before = text.slice(cursor, idx).trim();
      if (before) blocks.push({ kind: 'text', content: before });
    }
    blocks.push({
      kind: 'code',
      language: match[1] || '',
      content: (match[2] ?? '').replace(/\n$/, ''),
    });
    cursor = idx + match[0].length;
  }
  if (cursor < text.length) {
    const tail = text.slice(cursor).trim();
    if (tail) blocks.push({ kind: 'text', content: tail });
  }
  return blocks;
}

function renderInlineCode(text: string) {
  const parts = text.split(/(`[^`]+`)/g);
  let offset = 0;
  return parts.map((part) => {
    const key = `${offset}-${part.slice(0, 16)}`;
    offset += part.length;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          className="rounded bg-secondary/70 px-1 py-0.5 font-mono text-[11px] text-foreground"
          key={key}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

function SectionBody({ content }: { content: string }) {
  const blocks = splitCodeBlocks(content);
  let blockOffset = 0;
  return (
    <div className="space-y-2">
      {blocks.map((block) => {
        const blockKey = `${block.kind}-${blockOffset}-${block.content.slice(0, 24)}`;
        blockOffset += block.content.length + 1;
        if (block.kind === 'code') {
          return (
            <div
              className="overflow-hidden rounded-lg border border-border bg-secondary/40"
              key={blockKey}
            >
              <div className="flex items-center justify-between border-b border-border/60 bg-secondary/50 px-2.5 py-1 text-[11px] text-muted">
                <span className="font-mono">{block.language || 'code'}</span>
                <CopyButton label="复制代码" value={block.content} />
              </div>
              <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
                {block.content}
              </pre>
            </div>
          );
        }
        let lineOffset = 0;
        return (
          <div
            className="space-y-1 text-xs leading-relaxed text-foreground/90"
            key={blockKey}
          >
            {block.content.split('\n').map((line) => {
              const lineKey = `${lineOffset}-${line.slice(0, 20)}`;
              lineOffset += line.length + 1;
              return (
                <p className="whitespace-pre-wrap break-words" key={lineKey}>
                  {renderInlineCode(line)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function hasExpandableFindingSections(content: string): boolean {
  const sections = parseFindingSections(content);
  const hasLead = sections.some(
    (s) => s.label === null || s.label === '问题描述',
  );
  if (!hasLead) return false;
  return sections.some((s) => !PRIMARY_LABELS.has(s.label));
}

/** 结构化评审发现正文渲染组件：自动分段展示问题描述、代码依据、实际后果与修复建议，支持代码块复制与紧凑展开。 */
export function FindingDescription({
  content,
  compact = false,
  onToggleExpand,
  expandDisabled = false,
}: {
  content: string;
  compact?: boolean;
  onToggleExpand?: () => void;
  expandDisabled?: boolean;
}) {
  const sections = parseFindingSections(content);
  if (sections.length === 0) {
    return <p className="text-xs text-muted">无正文描述</p>;
  }

  const hasLead = sections.some(
    (s) => s.label === null || s.label === '问题描述',
  );
  const primary = hasLead
    ? sections.filter((s) => PRIMARY_LABELS.has(s.label))
    : sections;
  const secondary = hasLead
    ? sections.filter((s) => !PRIMARY_LABELS.has(s.label))
    : [];
  const canToggle = Boolean(onToggleExpand && secondary.length > 0);
  const visible = canToggle && compact ? primary : sections;
  const secondaryNames = secondary
    .map((item) => item.label)
    .filter((label): label is string => Boolean(label));
  const toggleLabel = compact
    ? `展开${secondaryNames.slice(0, 2).join('与')}${secondaryNames.length > 2 ? `等 ${secondaryNames.length} 项依据` : ''}`
    : '收起详细依据';

  let sectionNum = 0;

  return (
    <div className="space-y-2.5">
      {visible.map((section) => {
        if (section.label) sectionNum += 1;
        const toneClass =
          section.label === '实际后果'
            ? 'border-warning/30 bg-warning/5'
            : section.label === '修复建议'
              ? 'border-accent/25 bg-accent/5'
              : 'border-border/70 bg-secondary/15';
        return section.label ? (
          <div
            className={`space-y-1.5 rounded-lg border px-3 py-2 ${toneClass}`}
            key={`${section.label}-${section.content.slice(0, 24)}`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              {!compact ? (
                <span className="font-mono text-[10px] text-muted">
                  {String(sectionNum).padStart(2, '0')}
                </span>
              ) : null}
              <span>{section.label}</span>
            </div>
            <SectionBody content={section.content} />
          </div>
        ) : (
          <SectionBody
            content={section.content}
            key={`plain-${section.content.slice(0, 24)}`}
          />
        );
      })}

      {canToggle ? (
        <button
          aria-expanded={!compact}
          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline disabled:opacity-50"
          disabled={expandDisabled}
          onClick={onToggleExpand}
          type="button"
        >
          {compact ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronUp className="size-3.5" />
          )}
          <span>{toggleLabel}</span>
        </button>
      ) : null}
    </div>
  );
}
