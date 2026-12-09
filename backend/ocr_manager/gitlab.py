"""通过只读 GitLab API 查询合并结果和 MR 提交列表。"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any
from urllib.parse import quote, urlparse

import httpx

from ocr_manager.cancellation import check_cancellation


class GitLabClient:
    """统一 GitLab API 认证、超时与分页，避免信任 webhook 中的提交范围。"""

    def __init__(self, base_url: str, token: str) -> None:
        if not token:
            raise RuntimeError("缺少 GitLab API 只读凭据")
        self.base_url = base_url.rstrip("/")
        self.token = token

    def check_access(
        self,
        project_id: int,
        branch: str,
        remote_url: str,
        *,
        require_gate_write: bool = False,
    ) -> None:
        """确认凭据、项目路径与目标分支一致；开启合并门禁时额外核对写状态角色。"""

        branch_path = quote(branch, safe="")
        base = f"{self.base_url}/api/v4/projects/{project_id}"
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            check_cancellation()
            project = client.get(base)
            project.raise_for_status()
            check_cancellation()
            branch_response = client.get(f"{base}/repository/branches/{branch_path}")
            branch_response.raise_for_status()
        project_data = project.json()
        branch_data = branch_response.json()
        if not isinstance(project_data, dict) or not isinstance(branch_data, dict):
            raise ValueError("GitLab 项目或目标分支响应无效")
        scp = re.fullmatch(r"git@[^:]+:(.+)", remote_url)
        remote_path = scp.group(1) if scp else urlparse(remote_url).path.lstrip("/")
        expected_path = project_data.get("path_with_namespace")
        if (
            project_data.get("id") != project_id
            or branch_data.get("name") != branch
            or not isinstance(expected_path, str)
            or remote_path.removesuffix(".git") != expected_path
        ):
            raise ValueError("GitLab 项目或目标分支与配置不符")
        if require_gate_write:
            # GitLab 提交状态接口要求 Developer(30) 及以上角色；仅在返回权限字段时校验。
            permissions = project_data.get("permissions")
            if isinstance(permissions, dict):
                levels: list[int] = []
                for key in ("project_access", "group_access"):
                    entry = permissions.get(key)
                    if isinstance(entry, dict) and isinstance(entry.get("access_level"), int):
                        levels.append(int(entry["access_level"]))
                if levels and max(levels) < 30:
                    raise ValueError(
                        "GitLab 令牌权限不足：开启 MR 合并门禁需 Developer 及以上角色与 api scope"
                    )

    def get_merge_request(self, project_id: int, mr_iid: int) -> dict[str, Any]:
        """从 GitLab 重新读取 MR 末态与最终合并 SHA。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests/{mr_iid}"
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            check_cancellation()
            response = client.get(url)
            response.raise_for_status()
            data = response.json()
        if not isinstance(data, dict):
            raise ValueError("GitLab MR 响应无效")
        return data

    def list_commits(self, project_id: int, mr_iid: int) -> list[str]:
        """读取完整 MR 提交列表，不把第一页误当成全部范围。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests/{mr_iid}/commits"
        commits: list[str] = []
        page = 1
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            while True:
                check_cancellation()
                response = client.get(url, params={"per_page": 100, "page": page})
                response.raise_for_status()
                data = response.json()
                if not isinstance(data, list):
                    raise ValueError("GitLab MR 提交响应无效")
                for item in data:
                    if not isinstance(item, dict) or not isinstance(item.get("id"), str):
                        raise ValueError("GitLab MR 提交 SHA 无效")
                    commits.append(item["id"])
                next_page = response.headers.get("x-next-page", "")
                if not next_page:
                    return commits
                page = int(next_page)

    def list_merged_requests(self, project_id: int, since: datetime, until: datetime) -> list[int]:
        """扫描更新过的已合并 MR，按 merged_at 二次过滤；最多 100 页防止无界任务。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests"
        result: list[int] = []
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            for page in range(1, 101):
                check_cancellation()
                response = client.get(
                    url,
                    params={
                        "state": "merged",
                        "updated_after": since.isoformat(),
                        "per_page": 100,
                        "page": page,
                    },
                )
                response.raise_for_status()
                rows = response.json()
                if not isinstance(rows, list):
                    raise ValueError("GitLab MR 列表响应无效")
                for row in rows:
                    if not isinstance(row, dict) or not isinstance(row.get("iid"), int):
                        raise ValueError("GitLab MR 列表缺少 IID")
                    raw = row.get("merged_at")
                    if not isinstance(raw, str):
                        raise ValueError("GitLab MR 列表缺少合并时间")
                    merged = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                    if since <= merged <= until:
                        result.append(row["iid"])
                next_page = response.headers.get("x-next-page", "")
                if not next_page:
                    return result
            raise ValueError("补审范围超过 100 页，请缩小时间区间")

    def list_opened_merge_requests(
        self,
        project_id: int,
        target_branch: str,
        *,
        updated_after: datetime | None = None,
        per_page: int = 50,
    ) -> list[dict[str, Any]]:
        """拉取指定目标分支最近更新的打开中 MR，用于 Webhook 漏单兜底巡检。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests"
        params: dict[str, Any] = {
            "state": "opened",
            "target_branch": target_branch,
            "order_by": "updated_at",
            "sort": "desc",
            "per_page": max(1, min(100, per_page)),
            "page": 1,
        }
        if updated_after is not None:
            params["updated_after"] = updated_after.isoformat()
        with httpx.Client(timeout=15, headers={"PRIVATE-TOKEN": self.token}) as client:
            check_cancellation()
            response = client.get(url, params=params)
            response.raise_for_status()
            rows = response.json()
            if not isinstance(rows, list):
                raise ValueError("GitLab 打开中 MR 列表响应无效")
            return [row for row in rows if isinstance(row, dict)]

    def list_merge_request_diffs(self, project_id: int, mr_iid: int) -> list[dict[str, Any]]:
        """取得完整 MR diff；超过 100 页或响应不完整时拒绝猜测行位置。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests/{mr_iid}/diffs"
        result: list[dict[str, Any]] = []
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            for page in range(1, 101):
                check_cancellation()
                response = client.get(url, params={"per_page": 100, "page": page})
                response.raise_for_status()
                rows = response.json()
                if not isinstance(rows, list):
                    raise ValueError("GitLab MR diff 响应无效")
                if any(
                    not isinstance(row, dict)
                    or not isinstance(row.get("diff"), str)
                    or not isinstance(row.get("new_path"), str)
                    for row in rows
                ):
                    raise ValueError("GitLab MR diff 缺少路径或内容")
                result.extend(rows)
                next_page = response.headers.get("x-next-page", "")
                if not next_page:
                    return result
            raise ValueError("GitLab MR diff 超过 100 页")

    def post_inline_discussion(
        self,
        project_id: int,
        mr_iid: int,
        body: str,
        position: dict[str, str],
        marker: str,
    ) -> str:
        """发送前按隐藏标记查重；响应丢失后的重试不会重复发相同评论。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests/{mr_iid}/discussions"
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            for page in range(1, 101):
                check_cancellation()
                existing = client.get(url, params={"per_page": 100, "page": page})
                existing.raise_for_status()
                rows = existing.json()
                if not isinstance(rows, list):
                    raise ValueError("GitLab discussion 列表无效")
                for row in rows:
                    if isinstance(row, dict) and any(
                        isinstance(note, dict) and marker in str(note.get("body", ""))
                        for note in row.get("notes", [])
                    ):
                        return str(row.get("id", ""))
                next_page = existing.headers.get("x-next-page", "")
                if not next_page:
                    break
            else:
                raise ValueError("GitLab discussion 超过 100 页，无法确认幂等")
            check_cancellation()
            posted = client.post(
                url,
                data={
                    "body": f"{body}\n\n{marker}",
                    **{f"position[{key}]": value for key, value in position.items()},
                },
            )
            posted.raise_for_status()
            data = posted.json()
        if not isinstance(data, dict) or not isinstance(data.get("id"), str):
            raise ValueError("GitLab discussion 创建响应无效")
        return str(data["id"])

    def set_commit_status(
        self,
        project_id: int,
        sha: str,
        *,
        state: str,
        name: str,
        description: str,
        target_url: str | None = None,
        ref: str | None = None,
        pipeline_id: int | None = None,
    ) -> dict[str, Any]:
        """向提交写入外部流水线门禁状态；同态重复提交返回幂等结果。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/statuses/{quote(sha, safe='')}"
        payload: dict[str, Any] = {
            "state": state,
            "name": name,
            "description": description[:250],
        }
        if target_url:
            payload["target_url"] = target_url
        if ref:
            payload["ref"] = ref
        if pipeline_id is not None and pipeline_id > 0:
            payload["pipeline_id"] = pipeline_id
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            check_cancellation()
            response = client.post(url, json=payload)
            if response.status_code == 400:
                message = ""
                try:
                    raw = response.json()
                    message = str(raw.get("message", "")) if isinstance(raw, dict) else ""
                except ValueError:
                    message = response.text
                # GitLab 对同一非终态重复写入会返回 400，视为已处于目标态以保证幂等。
                if "Cannot transition status" in message and f"from :{state}" in message:
                    return {"state": state, "pipeline_id": pipeline_id}
            response.raise_for_status()
            data = response.json()
        if not isinstance(data, dict):
            raise ValueError("GitLab commit status 响应无效")
        return data

    def upsert_mr_note(
        self,
        project_id: int,
        mr_iid: int,
        body: str,
        marker: str,
        *,
        existing_note_id: int | None = None,
    ) -> int:
        """按隐藏标记原地更新单条 MR 汇总评论，避免每次提交重复刷屏。"""

        base_url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests/{mr_iid}/notes"
        full_body = f"{body}\n\n{marker}"
        with httpx.Client(timeout=20, headers={"PRIVATE-TOKEN": self.token}) as client:
            # 1. 已知评论 ID 时优先原地更新；若人工删除返回 404 则回退扫描新建。
            if existing_note_id is not None and existing_note_id > 0:
                check_cancellation()
                updated = client.put(f"{base_url}/{existing_note_id}", json={"body": full_body})
                if updated.status_code != 404:
                    updated.raise_for_status()
                    data = updated.json()
                    if isinstance(data, dict) and isinstance(data.get("id"), int):
                        return int(data["id"])
                    return existing_note_id

            # 2. 按隐藏标记分页查重，防止前一次响应丢失导致重复建楼。
            matched_id: int | None = None
            for page in range(1, 101):
                check_cancellation()
                listed = client.get(base_url, params={"per_page": 100, "page": page})
                listed.raise_for_status()
                rows = listed.json()
                if not isinstance(rows, list):
                    raise ValueError("GitLab MR 评论列表响应无效")
                for row in rows:
                    if (
                        isinstance(row, dict)
                        and isinstance(row.get("id"), int)
                        and marker in str(row.get("body", ""))
                    ):
                        matched_id = int(row["id"])
                        break
                if matched_id is not None:
                    break
                if not listed.headers.get("x-next-page"):
                    break
            else:
                raise ValueError("GitLab MR 评论超过 100 页，无法确认幂等")

            # 3. 命中已有评论原地 PUT 更新，否则 POST 新建汇总评论。
            check_cancellation()
            if matched_id is not None:
                response = client.put(f"{base_url}/{matched_id}", json={"body": full_body})
            else:
                response = client.post(base_url, json={"body": full_body})
            response.raise_for_status()
            data = response.json()
        if not isinstance(data, dict) or not isinstance(data.get("id"), int):
            raise ValueError("GitLab MR 汇总评论响应无效")
        return int(data["id"])

    def commit_merge_requests(self, project_id: int, sha: str) -> list[int]:
        """分页读取引入提交的 MR，不依赖较新版本的 state 参数，状态由详情复核。"""

        url = (f"{self.base_url}/api/v4/projects/{project_id}/repository/commits/"
               f"{quote(sha, safe='')}/merge_requests")
        result: list[int] = []
        with httpx.Client(
            timeout=20, follow_redirects=False, headers={"PRIVATE-TOKEN": self.token}
        ) as client:
            for page in range(1, 11):
                check_cancellation()
                response = client.get(url, params={"per_page": 100, "page": page})
                response.raise_for_status()
                rows = response.json()
                if not isinstance(rows, list):
                    raise ValueError("提交关联 MR 响应无效")
                for row in rows:
                    if not isinstance(row, dict) or type(row.get("iid")) is not int:
                        raise ValueError("提交关联 MR 身份缺失")
                    result.append(row["iid"])
                if not response.headers.get("x-next-page"):
                    return result
        raise ValueError("提交关联 MR 超过查询上限")


def project_web_url(gitlab_url: str, remote_url: str) -> str:
    """从已验证的 SSH remote 生成 GitLab 项目页面地址，供评审链接使用。"""

    scp = re.fullmatch(r"git@[^:]+:(.+)", remote_url)
    remote_path = scp.group(1) if scp else urlparse(remote_url).path.lstrip("/")
    return f"{gitlab_url.rstrip('/')}/{quote(remote_path.removesuffix('.git'), safe='/-_.~')}"
