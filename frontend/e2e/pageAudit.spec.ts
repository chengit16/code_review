/** @description 覆盖联动表单、截图草稿、退出和任务工作区改造；仅使用临时服务及合成响应。 */
import { expect, test } from "@playwright/test";

test("联动配置首次读取失败时停用编辑，恢复后按已读版本保存", async ({ page }) => {
  let readable = false;
  const writes: Record<string, unknown>[] = [];
  await page.route("**/api/feedback/config", async (route) => {
    if (route.request().method() === "PUT") {
      writes.push(route.request().postDataJSON());
      await route.fulfill({ json: { ...writes.at(-1), version: 43 } });
    } else if (!readable) {
      await route.fulfill({ status: 503, json: { detail: "合成读取失败" } });
    } else {
      await route.fulfill({ json: {
        version: 42, platform_enabled: true, repository_enabled: true, local_repo_path: "",
        local_base_branch: "stable", local_auto_push: false, enabled: false, gitlab_url: "",
        gitlab_project_id: null, base_branch: "main", model_profile_id: null,
        auto_draft_code: false, auto_create_mr: true, has_gitlab_token: false,
      } });
    }
  });
  await page.goto("/settings?tab=feedback");
  await expect(page.getByText("无法读取优化反馈联动配置")).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("button", { name: "保存配置" })).toHaveCount(0);
  readable = true;
  await page.getByRole("button", { name: "重新读取" }).click();
  const branch = page.getByLabel("本地基线分支");
  await expect(branch).toHaveValue("stable");
  await branch.fill("stable-next");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("tab", { name: "评审模型" }).click();
  await expect(branch).toHaveValue("stable-next");
  await page.getByRole("button", { name: "保存配置" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ expected_version: 42, local_base_branch: "stable-next", auto_draft_code: false });
});

test("取消上传中的反馈后新草稿不提交旧截图", async ({ page }) => {
  let releaseUpload: () => void = () => {};
  const pendingUpload = new Promise<void>((resolve) => { releaseUpload = resolve; });
  let uploadStarted = false;
  await page.route("**/api/feedback/attachments", async (route) => {
    uploadStarted = true;
    await pendingUpload;
    // 浏览器可能已取消上传；服务端的晚响应与下一张表单无关。
    await route.fulfill({ json: { id: 94, original_name: "合成截图.png" } }).catch(() => {});
  });
  await page.route("**/api/feedback", (route) => route.fulfill({ status: 422, json: { detail: "合成提交拦截" } }));
  await page.goto("/feedback");
  await page.getByRole("button", { name: "提交反馈" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "合成截图.png", mimeType: "image/png", buffer: Buffer.from("synthetic") });
  await expect.poll(() => uploadStarted).toBe(true);
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  await page.getByRole("button", { name: "提交反馈" }).click();
  releaseUpload();
  await page.getByLabel("标题", { exact: true }).fill("合成第二份反馈");
  await page.getByLabel("详细描述", { exact: true }).fill("用于检查新反馈不包含之前取消的截图");
  const request = page.waitForRequest((req) => req.method() === "POST" && new URL(req.url()).pathname === "/api/feedback");
  await page.getByRole("dialog").getByRole("button", { name: "提交反馈" }).click();
  expect((await request).postDataJSON()).toMatchObject({ title: "合成第二份反馈", attachment_ids: [] });
});

for (const role of ["admin", "reviewer", "reader"]) {
  test(`${role} 退出后立即卸载工作台并回到登录`, async ({ page }) => {
    let signedIn = true;
    await page.route("**/api/health", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), auth_mode: "users" } });
    });
    await page.route("**/api/auth/me", (route) => signedIn
      ? route.fulfill({ json: { id: 99, username: "验收账号", role } })
      : route.fulfill({ status: 401, json: { detail: "请登录" } }));
    await page.route("**/api/auth/logout", (route) => {
      signedIn = false;
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto("/jobs");
    await expect(page.getByRole("heading", { name: "评审任务" })).toBeVisible();
    await page.getByRole("button", { name: "退出管理台" }).click();
    await expect(page.getByRole("heading", { name: "登录 CR 管理台" })).toBeVisible();
    await expect(page.locator("main")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "用户名" })).toBeFocused();
  });
}

test("任务列表能按 MR 与分支区分，仓库下拉可点击", async ({ page }) => {
  await page.goto("/jobs");
  await expect(page.getByRole("link", { name: "合并事件", exact: true })).toBeVisible();
  await expect(page.getByText("合并后 MR !8 · develop").first()).toBeVisible();
  await page.getByRole("button", { name: "补触发 MR" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("combobox", { name: "仓库" }).click();
  await page.getByRole("option", { name: "验收任务项目" }).click();
  await expect(drawer.getByTitle("验收任务项目", { exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "补触发 MR" })).toBeDisabled();
  const requests: unknown[] = [];
  await page.route("**/api/repositories/*/mrs/batch-enqueue", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ json: [{ id: 7, status: "queued" }] });
  });
  await drawer.getByRole("textbox", { name: "MR 编号" }).fill("7");
  await drawer.locator(".mr-trigger-drawer-footer").getByRole("button", { name: "补触发 MR" }).click();
  await expect(drawer.getByText("MR !7：已加入队列")).toBeVisible();
  expect(requests).toEqual([{ ids: [7] }]);
  await drawer.getByRole("combobox", { name: "仓库" }).click();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeVisible();
  await expect(page.getByRole("option", { name: "验收任务项目" })).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(page.getByRole("button", { name: "补触发 MR" })).toBeFocused();
});


test("事件任务数打开持久化关联范围，发现链接定位到对应证据", async ({ page }) => {
  await page.goto("/events");
  await page.getByRole("link", { name: "5 个任务", exact: true }).click();
  await expect(page).toHaveURL(/event_id=2/);
  await expect(page.getByRole("link", { name: "查看任务 6" })).toBeVisible();
  await expect(page.getByRole("link", { name: "查看任务 1" })).toHaveCount(0);
  await page.goto("/jobs/1?finding_id=j1%3Aa1%3Ac0#job-result");
  await expect(page.locator(".finding-highlighted")).toContainText("示例发现");
  await expect(page.getByRole("link", { name: "返回任务列表" })).toHaveAttribute("href", "/jobs");
});

test("横屏导航可滚到末项，关闭后键盘焦点返回", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/jobs");
  const trigger = page.getByRole("button", { name: "打开导航" });
  await trigger.click();
  const navigation = page.getByRole("navigation", { name: "主导航" });
  const last = navigation.getByRole("link", { name: "系统设置", exact: true });
  await page.keyboard.press("Shift+Tab");
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(navigation).toBeHidden();
});

test("桌面差异表等宽、任务列可读、日志原始请求仅在选中详情展示", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/config-history?action=created");
  const diff = page.locator(".history-diff");
  await expect(diff.getByRole("columnheader", { name: "变更前" })).toBeVisible();
  const widths = await diff.getByRole("columnheader").evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().width));
  expect(widths[1]).toBeGreaterThan(120);
  expect(widths[1]).toBeCloseTo(widths[2], 0);
  await expect(diff.getByText("目标分支", { exact: true })).toHaveCount(1);
  await expect(diff.getByText("启用状态", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "核对并恢复" })).toBeInViewport();

  await page.goto("/jobs");
  const taskTable = page.locator(".jobs-table .ant-table-content");
  await expect(page.getByRole("link", { name: "查看任务 1" })).toBeVisible();
  expect(await taskTable.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);

  const action = "POST /api/example/with-a-long-maintenance-path";
  await page.route("**/api/audit-logs?*", (route) => route.fulfill({ json: {
    items: [{ id: 10, actor_name: "验收账号", client_ip: "127.0.0.1", created_at: "2026-12-18 07:00:00",
      action, action_label: action, category: "config", category_label: "系统配置", object_id: 1,
      object_type_label: "项目仓库", outcome: "success", summary: "更新项目连接配置" }],
    actors: ["验收账号"], total: 1,
  } }));
  await page.goto("/audit-logs");
  const row = page.getByRole("row", { name: "查看日志 10" });
  await expect(row).toContainText("系统配置");
  await expect(row).not.toContainText(action);
  await row.press("Enter");
  await expect(page.locator(".audit-evidence")).toContainText(action);
  await expect(page.getByText(action, { exact: true })).toHaveCount(1);
  const auditTable = page.locator(".audit-record-table .ant-table-content");
  expect(await auditTable.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

test("桌面总览先看到项目对比，执行页先看到费用与通知", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".feedback-ring")).toBeVisible();
  await expect(page.locator(".quality-trend-line").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "按项目查看" })).toBeInViewport();

  await page.goto("/jobs/1#job-execution");
  await expect(page.getByRole("heading", { name: "初审用量与费用" })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "飞书通知", exact: true })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "耗时与范围诊断" })).toBeHidden();
  await page.getByRole("button", { name: "耗时、范围与逐次执行" }).click();
  await expect(page.getByRole("heading", { name: "耗时与范围诊断" })).toBeVisible();
});

test("滚动查看靠后的版本和日志时，键盘选中的证据仍在视口", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/config-history-search?*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ json: { ...body, total: 25, items: Array.from({ length: 25 }, (_, index) => ({ ...body.items[0], id: 125 - index })) } });
  });
  await page.goto("/config-history");
  const revision = page.getByRole("row", { name: "查看版本 105", exact: true });
  await revision.scrollIntoViewIfNeeded();
  await revision.press("Enter");
  await expect(page.getByRole("heading", { name: /版本 #105/ })).toBeInViewport();
  await page.goto("/audit-logs");
  const log = page.getByRole("row", { name: /^查看日志 / }).nth(20);
  const logId = (await log.getAttribute("aria-label"))?.match(/\d+/)?.[0];
  expect(logId).toBeTruthy();
  await log.scrollIntoViewIfNeeded();
  await log.press("Enter");
  await expect(page.getByRole("heading", { name: `日志 #${logId}`, exact: true })).toBeInViewport();
});

test("手机首屏直接看到任务，执行摘要先于补审历史", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/jobs");
  const firstTask = page.locator(".jobs-table tbody tr[data-row-key]").first();
  await expect(firstTask).toBeVisible();
  expect((await firstTask.boundingBox())?.y).toBeLessThan(500);
  const project = page.getByRole("combobox", { name: "项目", exact: true });
  await expect(project).toBeHidden();
  await page.getByRole("button", { name: "更多筛选" }).click();
  await expect(project).toBeVisible();
  await page.goto("/jobs/1#job-execution");
  const cost = page.getByRole("heading", { name: "初审用量与费用", exact: true });
  await expect(cost).toBeInViewport();
  await expect(page.getByRole("heading", { name: "飞书通知", exact: true })).toBeInViewport();
  expect((await cost.boundingBox())?.y).toBeLessThan((await page.getByRole("heading", { name: "补审资格" }).boundingBox())!.y);
});
