/** @description 验证关键配置与评审流程；仅使用隔离数据库和合成凭据。 */
import { expect, test } from "@playwright/test";
import { mockRepositoryQuery } from "./unifiedFixture";

test.beforeEach(async ({ page }) => {
  await mockRepositoryQuery(page);
  // 模拟不支持带请求体 PATCH 的穿透入口，全部页面流程必须使用兼容写入。
  await page.route("**/api/**", async (route) => {
    if (route.request().method() === "PATCH") {
      await route.fulfill({ status: 502, body: "合成隧道拒绝 PATCH" });
    } else await route.fallback();
  });
});

test("项目新增、编辑、恢复和删除", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/repositories");
  await page.getByRole("button", { name: "添加仓库" }).click();
  await page.getByLabel("仓库地址").fill("https://gitlab.example.test/team/demo.git");
  await page.getByLabel("GitLab Token", { exact: true }).fill("synthetic-gitlab-token");
  await expect(page.getByText("仓库已识别", { exact: true })).toBeVisible();
  await page.route("**/api/repositories", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const body = route.request().postDataJSON(); delete body.query_session_id;
    await route.continue({ postData: JSON.stringify(body) });
  });
  await page.getByRole("button", { name: "保存仓库" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.getByRole("button", { name: "编辑 验收仓库" })).toBeVisible();
  await page.getByRole("button", { name: "编辑 验收仓库" }).click();
  await expect(page.getByRole("tab", { name: "基础接入" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "评审参数" }).click();
  await expect(page.getByRole("heading", { name: "项目评审参数" })).toBeVisible();
  await page.getByRole("tab", { name: "结果发布" }).click();
  await expect(page.getByRole("heading", { name: "GitLab 行内评论" })).toBeVisible();
  await page.getByRole("tab", { name: "基础接入" }).click();
  await expect(page.getByLabel("仓库地址")).toHaveValue("https://gitlab.example.test/team/demo.git");
  await page.getByRole("checkbox", { name: "目标分支 Push 评审", exact: true }).check();
  await page.getByRole("button", { name: "保存基础接入" }).click();
  await expect(page.getByText("基础接入配置已保存", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.getByRole("button", { name: "编辑 验收仓库" })).toBeVisible();
  await page.goto("/config-history");
  // 对象名称与版本分别加载，按对象单元格和新增版本定位，避免提前选中最新修改。
  await page.getByRole("row").filter({ has: page.getByRole("cell", { name: /验收仓库/ }) }).filter({ hasText: "新增" }).getByRole("button", { name: /恢复版本/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "确定", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("配置内容已恢复");
  await page.goto("/repositories");
  await page.getByRole("button", { name: "删除 验收仓库" }).click();
  await expect(page.getByRole("button", { name: "编辑 验收仓库" })).toHaveCount(0);
});

test("飞书兼容编辑保留凭据，删除立即更新列表", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/feishu");
  await page.getByRole("button", { name: "新增飞书配置" }).click();
  await page.getByLabel("配置名称").fill("验收飞书");
  await page.getByLabel("Webhook URL").fill("https://open.feishu.cn/open-apis/bot/v2/hook/synthetic");
  await page.getByRole("button", { name: "保存通知通道", exact: true }).click();
  await page.getByRole("button", { name: "编辑 验收飞书" }).click();
  await page.getByLabel("配置名称").fill("修改后飞书");
  const saved = page.waitForResponse((response) => response.request().method() === "POST"
    && /\/api\/notification-targets\/\d+$/.test(response.url()));
  await page.getByRole("button", { name: "保存通知通道", exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await page.getByRole("button", { name: "删除 修改后飞书" }).click();
  await expect(page.getByRole("status")).toContainText("飞书配置已删除");
  await expect(page.getByRole("button", { name: "编辑 修改后飞书" })).toHaveCount(0);
});

test("百练模型单价配置与评审详情用量", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "新增模型" }).click();
  await page.getByLabel("配置名称").fill("百练验收模型");
  await page.getByLabel("模型标识").fill("qwen-test");
  await page.getByLabel("API Key").fill("synthetic-key");
  await page.getByRole("button", { name: "可选：费用估算单价" }).click();
  await page.getByLabel("输入单价（每百万 Token）").fill("2");
  await page.getByLabel("输出单价（每百万 Token）").fill("8");
  await page.getByRole("button", { name: "保存模型" }).click();
  const row = page.getByRole("article", { name: "模型 百练验收模型" });
  await expect(row).toContainText("百练 / DashScope");
  await row.getByText("端点与计价", { exact: true }).click();
  await expect(row.getByText(/输入 2 \/ 输出 8/)).toBeVisible();
  await page.goto("/jobs/1");
  await expect(page.getByRole("heading", { name: "模型用量" })).toBeVisible();
  await expect(page.getByText("500,000")).toBeVisible();
  await expect(page.getByText("250,000")).toBeVisible();
  await expect(page.getByText("¥3.0000", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByText("历史报告与对比", { exact: true }).first().click();
  const reportControls = await page.locator("section").filter({ has: page.getByRole("heading", { name: "历史报告与对比" }) }).evaluate((section) =>
    Array.from(section.querySelectorAll("button, input")).map((element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    }),
  );
  for (const [index, first] of reportControls.entries()) {
    for (const second of reportControls.slice(index + 1)) {
      expect(first.right <= second.left || second.right <= first.left ||
        first.bottom <= second.top || second.bottom <= first.top).toBe(true);
    }
  }
  await page.screenshot({ path: "test-results/model-usage-mobile.png", fullPage: true });
});

test("告警设置布局与管理操作分页", async ({ page }) => {
  await page.goto("/operations?tab=alerts");
  await expect(page.getByRole("checkbox", { name: "主动飞书告警" })).toBeVisible();
  const alertControls = await page.locator(".operations-alert-form .alert-toggle, .operations-alert-form .ant-select, .operations-alert-form > button").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().bottom));
  expect(Math.max(...alertControls) - Math.min(...alertControls)).toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/operations-mobile.png", fullPage: true });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/operations?tab=maintenance");
  await page.getByText("管理操作审计", { exact: true }).click();
  const auditPages = page.getByLabel("审计日志分页");
  await expect(auditPages.getByRole("button", { name: "下一页", exact: true })).toBeEnabled();
  // 同一隔离库会积累其他用例的管理审计，不能将总页数固定为两页。
  const lastPage = Number(await auditPages.getByRole("spinbutton", { name: "跳转页码" }).getAttribute("max"));
  expect(lastPage).toBeGreaterThanOrEqual(2);
  await auditPages.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(auditPages.getByText(`第 2 / ${lastPage} 页`, { exact: false })).toBeVisible();
  if (lastPage > 2) {
    await auditPages.getByRole("spinbutton", { name: "跳转页码" }).fill(String(lastPage));
    await auditPages.getByRole("button", { name: "跳转", exact: true }).click();
    await expect(auditPages.getByText(`第 ${lastPage} / ${lastPage} 页`, { exact: false })).toBeVisible();
  }
  await expect(auditPages.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
  await page.screenshot({ path: "test-results/audit-pagination-desktop.png", fullPage: true });
});

test("跟进问题当前页批量处理、确认取消与恢复", async ({ page }) => {
  expect((await page.request.post("/api/review-issues/1", { data: { status: "open" } })).ok()).toBe(true);
  await page.goto("/issues");
  await expect(page.getByRole("checkbox", { name: "选择问题 1", exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "全选当前页" }).check();
  await page.getByLabel("批量处理说明").fill("统一核查：合成验收说明");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "批量标记已修复" }).click();
  await expect(page.getByRole("checkbox", { name: "选择问题 1", exact: true })).toBeChecked();
  await page.screenshot({ path: "test-results/issue-batch-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator(".issue-batch-bar").screenshot({ path: "test-results/issue-batch-mobile.png" });
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "批量标记已忽略" }).click();
  await expect(page.getByRole("status")).toContainText("更新 1 条");
  await expect(page.getByRole("checkbox", { name: "选择问题 1", exact: true })).toHaveCount(0);
  await page.goto("/issues?status=ignored");
  await page.getByRole("checkbox", { name: "全选当前页" }).check();
  await page.getByRole("button", { name: "批量恢复待处理" }).click();
  await expect(page.getByRole("status")).toContainText("更新 1 条");
  await page.goto("/issues?status=all");
  await page.getByRole("checkbox", { name: "全选当前页" }).check();
  await page.getByRole("button", { name: "批量标记已修复" }).click();
  await expect(page.getByRole("status")).toContainText("更新 1 条");
  await expect(page.getByRole("row").filter({ hasText: "#1" })).toContainText("已修复");
  await page.getByRole("checkbox", { name: "全选当前页" }).check();
  await page.getByRole("button", { name: "批量恢复待处理" }).click();
  await expect(page.getByRole("status")).toContainText("更新 1 条");
});

test("部分结果、反馈与重审", async ({ page }) => {
  expect((await page.request.post("/api/review-issues/1", { data: { status: "open" } })).ok()).toBe(true);
  await page.request.delete("/api/jobs/1/feedback/0");
  await page.goto("/jobs/1");
  await expect(page.getByText("部分完成").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /跟进问题 #\d+/ })).toBeVisible();
  await expect(page.getByLabel("发现 1 的处理状态", { exact: true })).toHaveText("待处理");
  const helpful = page.getByRole("button", { name: "有帮助", exact: true });
  await helpful.click();
  await expect(helpful).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("发现 1 的处理状态", { exact: true })).toHaveText("已处理");
  const feedback = page.getByRole("button", { name: "误报", exact: true });
  await feedback.click();
  await expect(feedback).toHaveAttribute("aria-pressed", "true");
  await expect(helpful).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByLabel("发现 1 的处理状态", { exact: true })).toHaveText("已处理");
  await page.reload();
  await expect(feedback).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("发现 1 的处理状态", { exact: true })).toHaveText("已处理");
  const listing = await page.request.get("/api/review-issues?status=open");
  expect((await listing.json()).total).toBe(1);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator(".findings-section").screenshot({ path: "test-results/finding-handled-mobile.png" });
  await feedback.click();
  await expect(feedback).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByLabel("发现 1 的处理状态", { exact: true })).toHaveText("待处理");
  await expect(page.getByRole("button", { name: "已修复", exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator(".findings-section").screenshot({ path: "test-results/finding-handled-desktop.png" });
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "重新评审" }).click();
  await expect(page.getByText("排队中").first()).toBeVisible();
});

test("评审任务与独立事件中心入口", async ({ page }) => {
  await page.goto("/jobs");
  await expect(page.getByRole("heading", { name: "评审任务" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Token 消耗" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "发现 / 价值反馈" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "耗时 / 尝试" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "创建时间" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "预估费用" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "合并事件" })).toBeVisible();
  await expect(page.getByText("按合并时间补审", { exact: true })).toHaveCount(0);
  const commandBarTops = await page.locator(".page-actions .row-actions").getByRole("button").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top));
  expect(commandBarTops).toHaveLength(2);
  expect(Math.max(...commandBarTops) - Math.min(...commandBarTops)).toBeLessThan(2);
  const filterControlBoxes = await page.locator(".jobs-filter-main .ant-select, .jobs-filter-main input:not(.ant-select-input), .jobs-filter-main button").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON()));
  expect(filterControlBoxes.length).toBeGreaterThanOrEqual(4);
  for (const [index, first] of filterControlBoxes.entries()) {
    for (const second of filterControlBoxes.slice(index + 1)) {
      expect(first.right <= second.left || second.right <= first.left || first.bottom <= second.top || second.bottom <= first.top).toBe(true);
    }
  }
  await page.screenshot({ path: "test-results/job-list-desktop.png", fullPage: true });

  await page.getByRole("button", { name: "补触发 MR", exact: true }).click();
  const trigger = page.getByRole("dialog");
  await trigger.getByRole("combobox", { name: "仓库" }).click();
  await page.getByRole("option", { name: "验收任务项目" }).click();
  await page.route("**/api/repositories/*/mrs/batch-enqueue", (route) => route.fulfill({ json: [{ id: 27, status: "queued" }] }));
  await trigger.getByRole("textbox", { name: "MR 编号" }).fill("27");
  await trigger.getByRole("button", { name: "补触发 MR", exact: true }).click();
  await expect(page.getByText("MR !27：已加入队列")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(async () => (await trigger.boundingBox())?.width).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/job-trigger-mobile.png", fullPage: true });

  await page.goto("/events");
  await expect(page.getByRole("heading", { name: "合并事件" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "列表状态" })).toBeVisible();
  await expect(page.getByRole("link", { name: "去任务页补审 MR" })).toHaveAttribute("href", "/jobs");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/event-center-mobile.png", fullPage: true });
});

test("窄屏导航与布局", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/repositories");
  await expect(page.getByRole("heading", { name: "项目配置" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "打开导航" }).click();
  await page.getByRole("link", { name: "系统设置" }).click();
  await page.getByRole("tab", { name: "飞书通知" }).click();
  await expect(page.getByRole("tabpanel", { name: "飞书通知" })).toBeVisible();
  await expect(page.getByRole("button", { name: "新增飞书配置" })).toBeVisible();
  await page.screenshot({ path: "test-results/mobile.png", fullPage: true });
});

test("详情连续导航跨页保留筛选、刷新与首尾边界", async ({ page }) => {
  const search = "?page=2&page_size=2&mr_iid=8&target_branch=main";
  await page.goto(`/jobs${search}`);
  await page.getByRole("link", { name: "查看任务 2", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^任务 #2\b/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "下一条", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "上一条", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^任务 #4\b/ })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "上一条", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^任务 #6\b/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "上一条", exact: true })).toBeDisabled();
  await page.screenshot({ path: "test-results/job-navigation-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "下一条", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/job-navigation-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "下一条", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^任务 #4\b/ })).toBeVisible();
  await page.getByRole("link", { name: "返回任务列表" }).click();
  await expect(page).toHaveURL(`/jobs${search}`);
  await expect(page.getByRole("link", { name: "查看任务 2", exact: true })).toBeVisible();
});

test("账号模式登录与只读界面", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/users");
  await page.getByRole("button", { name: "添加账号" }).click();
  await page.getByLabel("用户名").fill("browser-admin");
  await page.getByLabel("密码", { exact: true }).fill("browser-password-123");
  await page.getByRole("combobox", { name: "角色", exact: true }).click();
  await page.getByRole("option", { name: "管理员" }).click();
  await page.getByRole("button", { name: "保存账号" }).click();
  await expect(page.getByText("browser-admin", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "添加账号" }).click();
  await page.getByLabel("用户名").fill("browser-reader");
  await page.getByLabel("密码", { exact: true }).fill("browser-password-123");
  await page.getByRole("button", { name: "保存账号" }).click();
  await expect(page.getByText("browser-reader", { exact: true })).toBeVisible();
  const readerRow = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "browser-reader", exact: true }) });
  await expect(readerRow).toContainText("只读");
  await expect(readerRow).toContainText("已启用");
  await expect(readerRow.getByRole("combobox")).toHaveCount(0);
  await expect(readerRow.getByRole("button", { name: "编辑 browser-reader" })).toBeVisible();
  await readerRow.getByRole("button", { name: "编辑 browser-reader" }).click();
  await expect(page.getByRole("heading", { name: "编辑 browser-reader" })).toBeVisible();
  await expect(page.getByLabel("启用账号")).toBeChecked();
  await page.getByLabel("新密码（留空则不修改）").fill("browser-password-123");
  await page.getByRole("button", { name: "保存账号" }).click();
  await expect(page.getByRole("status")).toContainText("账号已更新");
  await page.screenshot({ path: "test-results/users-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/users-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel("启用多人账号登录").click();
  await expect(page.getByLabel("用户名")).toBeVisible();
  await page.getByLabel("用户名").fill("browser-reader");
  await page.getByLabel("密码", { exact: true }).fill("browser-password-123");
  await page.getByRole("button", { name: "进入管理台" }).click();
  await expect(page.getByText("browser-reader · 只读")).toBeVisible();
  await expect(page.getByRole("link", { name: "项目配置" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "系统设置" })).toHaveCount(0);
  await page.getByRole("link", { name: "项目总览" }).click();
  await expect(page.getByRole("region", { name: "项目数据", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "项目核心指标" })).toBeVisible();
  await page.getByRole("link", { name: "评审任务", exact: true }).click();
  await page.getByRole("link", { name: "查看任务 1" }).click();
  await expect(page.getByText("部分完成").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "重新评审" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "误报" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "上一条", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "上一条", exact: true }).click();
  await expect(page.getByRole("heading", { name: "任务 #2", exact: true })).toBeVisible();
});
