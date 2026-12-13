"""将共享存储层的参数和少量 SQLite 表达式映射到 PostgreSQL 方言。"""

from __future__ import annotations

import re
from functools import lru_cache

# 只转换由程序生成的 SQL，业务输入始终由驱动绑定。
TOKEN = re.compile(r"'(?:''|[^'])*'|\"(?:\"\"|[^\"])*\"|--[^\n]*|/\*.*?\*/|"
                   r"(?<!:):[a-zA-Z_]\w*|\?|[a-zA-Z_]\w*|[^\S\n]+|.", re.DOTALL)
FUNCTIONS = {
    "json_extract": "ocr_json_text", "json_type": "ocr_json_type",
    "json_valid": "ocr_json_valid", "json_each": "ocr_json_each", "json_remove": "ocr_json_remove",
    "json_array_length": "ocr_json_array_length", "json_object": "jsonb_build_object",
    "date": "ocr_date", "datetime": "ocr_datetime", "julianday": "ocr_julianday",
    "instr": "strpos",
}
NUMERIC_JSON_PATHS = frozenset({
    "comment_index", "excluded_count", "recovery_id", "scheme_id", "start_line", "trial",
    "will_review", "selected", "completed", "reused", "failed", "waived",
})
STRUCTURED_JSON_PATHS = frozenset({"comments", "usage", "pricing"})
# 这些插入的调用方读取 lastrowid；返回值来自本条语句，避免触发器序列干扰。
ID_INSERTS = frozenset({
    "agent_capability_checks", "agent_evolution_replays", "agent_evolution_runs",
    "agent_evolution_samples", "agent_mcp_services", "agent_reviews", "agent_schemes",
    "agent_skills", "connection_checks", "feedback_attachments", "feedback_automation_runs",
    "feedback_events", "feedback_issues", "job_identity", "management_users", "merge_events",
    "model_profiles", "mr_backfills", "notification_targets", "premerge_reviews", "repositories",
    "repository_discoveries", "review_issues", "review_jobs", "review_recoveries", "rule_previews",
})


def _translate_functions(statement: str) -> str:
    # 方言保留 JSON 文本的显式数值和嵌套对象语义，避免把历史 JSON 无条件强转。
    statement = re.sub(r"\bstrftime\('%Y-%m-%dT%H:%M:%fZ'\s*,\s*'now'\)",
                       "ocr_now_iso()", statement, flags=re.I)
    statement = re.sub(r"\bprintf\('\+%d seconds'\s*,", "format('+%s seconds',", statement,
                       flags=re.I)
    statement = re.sub(r"\b(min)\(\s*300\s*,", "LEAST(300,", statement, flags=re.I)
    statement = re.sub(r"\b(max)\(\s*0\s*,", "GREATEST(0,", statement, flags=re.I)
    statement = re.sub(r"\btypeof\((\w+)\.key\)", r"\1.key_type", statement, flags=re.I)
    # 这些判断的操作数来自整数标记。保留旧调用位置的参数语义。
    statement = re.sub(r"\b(WHEN\s+\?)(?=\s+(?:THEN|OR|AND)\b)", r"\1<>0",
                       statement, flags=re.I)
    statement = re.sub(r"\bIS\s+(NOT\s+)?(?=\?)",
                       lambda match: "IS DISTINCT FROM " if match[1] else "IS NOT DISTINCT FROM ",
                       statement, flags=re.I)
    return statement


def _function_name(tokens: list[str], index: int, name: str) -> str:
    if index + 1 == len(tokens) or tokens[index + 1] != "(":
        return tokens[index]
    if name != "json_extract":
        return FUNCTIONS.get(name, tokens[index])
    depth = 0
    for offset in range(index + 1, len(tokens)):
        token = tokens[offset]
        if token == "(":
            depth += 1
        elif token == ")":
            depth -= 1
            if not depth:
                break
        elif token == "," and depth == 1:
            path = next((item for item in tokens[offset + 1:] if not item.isspace()), "")
            leaf = path.removesuffix("'").rsplit(".", 1)[-1]
            if path.startswith("'$.") and leaf in NUMERIC_JSON_PATHS:
                return "ocr_json_number"
            if path.startswith("'$.") and leaf in STRUCTURED_JSON_PATHS:
                return "ocr_json_path"
            break
    return "ocr_json_text"


@lru_cache(maxsize=512)
def compile_sql(
    command: str, bind: bool, *, allow_returning: bool = True
) -> tuple[str, bool, bool]:
    """返回驱动 SQL、是否需要写锁及是否读取自动返回的插入 ID。"""

    statement = _translate_functions(command.strip().rstrip(";"))
    insert = re.match(r"INSERT\s+(OR IGNORE\s+)?INTO\s+(\w+)", statement, re.I)
    if insert and insert[1]:
        statement = "INSERT INTO " + statement[insert.start(2):] + " ON CONFLICT DO NOTHING"
    returns_id = bool(allow_returning and insert and insert[2].lower() in ID_INSERTS
                      and not re.search(r"\bRETURNING\b", statement, re.I))
    if returns_id:
        statement += " RETURNING id"
    tokens = TOKEN.findall(statement)
    operation = next((token.lower() for token in tokens if token.isidentifier()), "")
    mutations = {"insert", "update", "delete"}
    writes = operation in mutations or (
        operation == "with" and any(token.lower() in mutations for token in tokens)
    )
    rendered = []
    for index, token in enumerate(tokens):
        name = token.lower()
        if token == "?":
            rendered.append("%s")
        elif token.startswith(":") and len(token) > 1:
            rendered.append(f"%({token[1:]})s")
        elif name == "current_timestamp":
            rendered.append("ocr_datetime('now')")
        elif name in FUNCTIONS:
            rendered.append(_function_name(tokens, index, name))
        else:
            rendered.append(token.replace("%", "%%") if bind else token)
    return "".join(rendered), writes, returns_id
