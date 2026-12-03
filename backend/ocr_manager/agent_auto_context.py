"""从固定头提交提取 JavaScript 和 TypeScript 的有界评审上下文。"""

from __future__ import annotations

import hashlib
import json
import posixpath
import re
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path, PurePosixPath
from time import monotonic

from tree_sitter import Language, Node, Parser
from tree_sitter_typescript import language_tsx, language_typescript

from ocr_manager.cancellation import check_cancellation
from ocr_manager.range_preflight import read_git_objects
from ocr_manager.review_prototype.input import DiffPage

_PARSERS = {".ts": language_typescript, ".js": language_tsx,
            ".tsx": language_tsx, ".jsx": language_tsx}
_IDENTIFIERS = {"identifier", "property_identifier", "type_identifier",
                "shorthand_property_identifier", "shorthand_property_identifier_pattern"}
_BLOCKS = {"lexical_declaration", "function_declaration", "method_definition",
           "expression_statement", "jsx_opening_element", "jsx_self_closing_element"}
_DECLARATIONS = {"variable_declarator", "function_declaration", "method_definition",
                 "class_declaration", "interface_declaration", "type_alias_declaration"}
_WHOLE_FILE_BYTES = 2_400
_SAME_FILE_BYTES = 6_144
_DEPENDENCY_BYTES = 3_072
_MAX_BLOB_BYTES = 64 * 1024


def supports_auto_context(path: str) -> bool:
    """判断该文件是否可用内置语法解析器。"""

    return PurePosixPath(path).suffix in _PARSERS


def _nodes(root: Node) -> Iterator[Node]:
    pending = [root]
    while pending:
        node = pending.pop()
        yield node
        pending.extend(reversed(node.named_children))


def _value(node: Node) -> str:
    return (node.text or b"").decode("utf-8")


def _names(node: Node) -> set[str]:
    return {_value(child) for child in _nodes(node) if child.type in _IDENTIFIERS}


def _span(node: Node) -> tuple[int, int]:
    return node.start_point.row, node.end_point.row + bool(node.end_point.column)


@dataclass(frozen=True)
class _Source:
    path: str
    text: bytes
    lines: list[str]
    syntax: Node


@dataclass(frozen=True)
class _Fragment:
    path: str
    line: int
    end_line: int
    sha256: str
    excerpt: str

    def evidence(self, commit: str) -> dict[str, object]:
        return {"path": self.path, "commit": commit, "line": self.line,
                "end_line": self.end_line, "sha256": self.sha256, "excerpt": self.excerpt}


def _fragment(source: _Source, start: int, end: int, budget: int) -> _Fragment | None:
    excerpt = "\n".join(source.lines[start:end])
    if not excerpt.strip() or len(excerpt.encode()) > budget:
        return None
    return _Fragment(source.path, start + 1, end, hashlib.sha256(source.text).hexdigest(),
                     excerpt)


def _same_file(source: _Source, rows: set[int], names: set[str]) -> list[_Fragment]:
    full = _fragment(source, 0, len(source.lines), _WHOLE_FILE_BYTES)
    if full:
        return [full]
    near = (max(min(rows) - 10, 0), min(max(rows) + 11, len(source.lines)))
    neighbors = {_value(node) for node in _nodes(source.syntax)
                 if node.type in _IDENTIFIERS and near[0] <= node.start_point.row < near[1]}
    related = []
    for node in _nodes(source.syntax):
        if node.type in _BLOCKS:
            start, end = _span(node)
            if 0 < end - start <= 45 and node.end_byte - node.start_byte <= 8_192:
                block_names = _names(node)
                hits = 3 * len(names & block_names) + len(neighbors & block_names)
                if hits:
                    if start < near[1] and end > near[0]:
                        near = min(start, near[0]), max(end, near[1])
                    else:
                        related.append((-hits, start, end))
    spans = [near, *((max(0, start - 2), min(len(source.lines), end + 3))
                     for _, start, end in sorted(related))]
    return _select_fragments(source, spans, _SAME_FILE_BYTES, 8)


def _select_fragments(source: _Source, spans: list[tuple[int, int]],
                      budget: int, limit: int) -> list[_Fragment]:
    result: list[_Fragment] = []
    for start, end in spans:
        if any(start < item.end_line and end >= item.line for item in result):
            continue
        excerpt = _fragment(source, start, end, budget)
        if excerpt:
            result.append(excerpt)
            budget -= len(excerpt.excerpt.encode())
            if len(result) >= limit:
                break
    return result


def _dependency_fragments(source: _Source, names: set[str], budget: int) -> list[_Fragment]:
    declarations: dict[str, list[Node]] = {}
    for node in _nodes(source.syntax):
        name = node.child_by_field_name("name") if node.type in _DECLARATIONS else None
        if name and name.type in _IDENTIFIERS:
            declarations.setdefault(_value(name), []).append(node)
    direct = [node for name in sorted(names) for node in declarations.get(name, ())]
    additional = set().union(*(_names(node) for node in direct)) - names
    linked = [node for name in sorted(additional) for node in declarations.get(name, ())]
    spans = []
    for node in (*direct, *linked):
        start, end = _span(node)
        spans.append((start, min(end, start + 35)))
    return _select_fragments(source, spans, budget, 4)


class AutoContext:
    """在单次评审内缓存固定对象，并为当前差异页选取可引用的片段。"""

    def __init__(self, root: Path, head: str) -> None:
        self.root, self.head = root, head
        self._load = lru_cache(maxsize=12)(self._parse)
        self._aliases = lru_cache(maxsize=1)(self._load_aliases)

    def _read_blob(self, path: str, deadline: float) -> bytes | None:
        entry = read_git_objects(self.root, [
            "--literal-pathspecs", "ls-tree", "--format=%(objectmode) %(objectname)",
            self.head, "--", path,
        ], deadline, 256).split()
        if len(entry) != 2 or entry[0] not in {b"100644", b"100755"}:
            return None
        raw = read_git_objects(self.root, ["cat-file", "blob", entry[1].decode("ascii")],
                               deadline, _MAX_BLOB_BYTES)
        return None if b"\0" in raw else raw

    def _parse(self, path: str) -> _Source | None:
        check_cancellation()
        try:
            raw = self._read_blob(path, monotonic() + 0.35)
            if not raw:
                return None
            parser = Parser(Language(_PARSERS[PurePosixPath(path).suffix]()))
            return _Source(path, raw, raw.decode().splitlines(), parser.parse(raw).root_node)
        except (OSError, ValueError, TimeoutError, subprocess.SubprocessError):
            return None

    def _load_aliases(self) -> tuple[str, dict[str, list[str]]]:
        try:
            raw = self._read_blob("tsconfig.json", monotonic() + 0.35) or b"{}"
            clean = re.sub(r'"(?:\\.|[^"\\])*"|//[^\r\n]*|/\*[\s\S]*?\*/',
                           lambda match: match[0] if match[0].startswith('"') else " ",
                           raw.decode())
            clean = re.sub(r'"(?:\\.|[^"\\])*"|,(?=\s*[}\]])',
                           lambda match: match[0] if match[0].startswith('"') else "", clean)
            config = json.loads(clean)
            options = config.get("compilerOptions", {}) if isinstance(config, dict) else {}
            if not isinstance(options, dict):
                return ".", {}
            base = options.get("baseUrl", ".")
            paths = options.get("paths", {})
            return (base if isinstance(base, str) else ".",
                    {key: [part for part in items[:4] if isinstance(part, str)]
                     for key, items in list(paths.items())[:64]
                     if len(key) <= 240 and isinstance(items, list)}
                    if isinstance(paths, dict) else {})
        except (OSError, ValueError, TimeoutError, subprocess.SubprocessError):
            return ".", {}

    def _resolve(self, source: str, specifier: str) -> Iterator[str]:
        if specifier.startswith(("./", "../")):
            candidates = [posixpath.join(posixpath.dirname(source), specifier)]
        else:
            base, aliases = self._aliases()
            candidates = []
            for alias, paths in aliases.items():
                pattern = re.escape(alias).replace(r"\*", "(.*)")
                match = re.fullmatch(pattern, specifier)
                if match and len(match.groups()) <= 1:
                    suffix = match[1] if match.groups() else ""
                    candidates.extend(posixpath.join(base, path.replace("*", suffix))
                                      for path in paths)
        for candidate in candidates[:4]:
            path = posixpath.normpath(candidate)
            if (path.startswith(("/", "../")) or path in {".", ".."}
                    or {".git", "node_modules"} & set(PurePosixPath(path).parts)
                    or any(ord(char) < 32 for char in path)):
                continue
            if supports_auto_context(path):
                yield path
            else:
                yield from (path + suffix for suffix in _PARSERS)
                yield from (path + "/index" + suffix for suffix in _PARSERS)

    def _dependencies(self, source: _Source, names: set[str], deadline: float
                      ) -> list[_Fragment]:
        bindings = names.copy()
        for node in _nodes(source.syntax):
            name = node.child_by_field_name("name") if node.type == "variable_declarator" else None
            if name and _value(name) in names:
                bindings.update(_names(node))
        result: list[_Fragment] = []
        budget = _DEPENDENCY_BYTES
        attempted: set[str] = {source.path}
        for statement in source.syntax.named_children:
            if statement.type != "import_statement":
                continue
            imported = _names(statement)
            if not imported & bindings:
                continue
            module = statement.child_by_field_name("source")
            if module is None:
                continue
            for path in self._resolve(source.path, _value(module)[1:-1]):
                if monotonic() >= deadline or len(attempted) >= 17:
                    return result
                if path in attempted:
                    continue
                attempted.add(path)
                dependency = self._load(path)
                if dependency is not None:
                    found = _dependency_fragments(dependency, bindings | imported, budget)
                    result.extend(found)
                    budget -= sum(len(item.excerpt.encode()) for item in found)
                    break
            if len(result) >= 4 or budget < 256:
                break
        return result[:4]

    def collect(self, page: DiffPage, deadline: float) -> list[_Fragment]:
        """从实际改动标识符选取同文件片段，并解析一层本地导入。"""

        if not supports_auto_context(page.path) or monotonic() >= deadline:
            return []
        source = self._load(page.path)
        if source is None:
            return []
        changed = {line.head_line - 1 for line in page.lines
                   if line.head_line is not None and line.base_line is None}
        rows = changed or {line.head_line - 1 for line in page.lines if line.head_line is not None}
        if not rows:
            return []
        names = {_value(node) for node in _nodes(source.syntax)
                 if node.type in _IDENTIFIERS and node.start_point.row in rows}
        return [*_same_file(source, rows, names), *self._dependencies(source, names, deadline)]
