/** @description 项目首页数据优先层级、筛选、响应式与运行隔离；仅使用隔离服务和合成数据。 */
import { expect, test } from "@playwright/test";

const snapshot = {
  summary: { reviews: 20, failed_reviews: 2, generated: 46, published: 32, new_issues: 18, new_still_open: 12, fixed: 5, ignored: 2, open_now: 18, feedback_marked: 8, false_positive: 1 },
  quality: {
    pending_severity: { critical: 1, high: 3, medium: 20, low: 4, unclassified: 2 },
    summary: { total: 210, helpful: 90, false_positive: 30, ignored: 60, unmarked: 30 },
    since: "2026-10-01 00:00:00", until: "2026-10-31 00:00:00", unavailable_sources: 0,
    trend: Array.from({ length: 30 }, (_, index) => ({ day: `2026-10-${String(index + 1).padStart(2, "0")}`, total: 7, helpful: 3, false_positive: 1, ignored: 2, unmarked: 1 })),
    categories: [{ name: "security", total: 210, helpful: 90, false_positive: 30, ignored: 60, unmarked: 30 }],
    projects: [{ id: 1, name: "合成项目与长名称".repeat(3), total: 210, helpful: 90, false_positive: 30, ignored: 60, unmarked: 30 }],
  },
  current_status_counts: { open: 18, fixed: 5, ignored: 7, merged: 1 },
  current_issues: { open_count: 18, severity_counts: { critical: 1, high: 3, medium: 8, low: 4, unclassified: 2 } },
  trend: Array.from({ length: 30 }, (_, index) => ({ day: `2026-10-${String(index + 1).padStart(2, "0")}`, new: index % 8, fixed: index % 4 })),
  categories: [{ category: "security", generated: 14, issues: 8, open_issues: 5 }, { category: "style", generated: 7, issues: 6, open_issues: 3 }],
  projects: [{ id: 1, name: "合成项目与长名称".repeat(3), open_issues: 8, new_issues: 10, fixed_issues: 2, generated: 22, published: 15, reviews: 12, critical_issues: 1, high_issues: 2 }, { id: 2, name: "次要项目", open_issues: 3, new_issues: 8, fixed_issues: 3, generated: 11, published: 8, reviews: 8, critical_issues: 0, high_issues: 1 }],
};
const runtime = { summary: { repositories: 2, queued: 1, running: 1, complete: 20, attention: 3, historical_failed: 9, notification_failed: 2, total: 32 }, todo: { events_attention: 1, premerge_failed: 2, premerge_partial: 1 }, issue_todo: { open_count: 18, severity_counts: snapshot.current_issues.severity_counts }, activity: { queued: 1, running: 1, total: 2 }, recent: [] };

for (const width of [1440, 390, 320]) {
  test(`反馈趋势直接展示且没有折叠开关 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.route("**/api/overview", (route) => route.fulfill({ json: runtime }));
    await page.route("**/api/review-effectiveness**", (route) => route.fulfill({ json: snapshot }));
    await page.goto("/?days=30");
    const quality = page.getByRole("region", { name: "评审反馈", exact: true });
    const chart = quality.getByRole("region", { name: "反馈趋势图，可横向滚动" });
    await expect(chart).toBeVisible();
    await expect(quality.getByRole("button", { name: /展开反馈趋势|收起反馈趋势/ })).toHaveCount(0);
    await expect(quality.getByRole("group", { name: /四类反馈按日期并排/ })).toBeVisible();
    await quality.getByRole("button", { name: "查看反馈数据" }).click();
    await expect(quality.getByRole("table", { name: "反馈价值数据（UTC）" })).toBeVisible();
    await quality.getByRole("button", { name: "收起反馈数据" }).click();
    await expect(chart).toBeVisible();
    await page.reload();
    await expect(chart).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`trend-visible-${width}.png`), fullPage: true, animations: "disabled" });
  });
}

for (const width of [1440, 1280, 768, 390, 320]) {
  test(`项目总览 ${width}px 优先展示项目数据并保持窄屏可读`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/overview", (route) => route.fulfill({ json: runtime }));
    await page.route("**/api/repositories", (route) => route.fulfill({ json: [{ id: 1, name: "合成项目与长名称".repeat(3) }, { id: 2, name: "次要项目" }] }));
    await page.route("**/api/review-effectiveness**", (route) => route.fulfill({ json: snapshot }));
    await page.goto("/?days=30&repository_id=1");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("项目总览");
    const filters = page.getByRole("region", { name: "总览筛选" });
    await expect(filters.getByRole("combobox", { name: "项目" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "近 30 天" })).toBeChecked();
    await expect(page.getByRole("region", { name: "项目核心指标" })).toContainText("本期评审数");
    await expect(page.getByRole("region", { name: "项目核心指标" })).toContainText("待反馈发现");
    await expect(page.getByRole("button", { name: "反馈处理率 86%（180/210）" })).toBeVisible();
    const comparison = page.getByRole("region", { name: "发现类别" });
    await expect(comparison.getByRole("link", { name: "查看安全待反馈 30 条发现" })).toBeVisible();
    await expect(comparison.getByRole("columnheader", { name: "待反馈" })).toHaveAttribute("aria-sort", "descending");
    expect(await comparison.getByRole("columnheader").evaluateAll((headers) =>
      headers.every((header) => header.scrollWidth <= header.clientWidth),
    )).toBe(true);
    const quality = page.getByRole("region", { name: "评审反馈" });
    await expect(quality).toBeVisible();
    expect((await comparison.boundingBox())!.y).toBeLessThan((await quality.boundingBox())!.y);
    await expect(quality.getByRole("radio", { name: "问题状态" })).toHaveCount(0);
    await expect(quality.getByRole("link", { name: "查看有帮助 90 条发现" })).toBeVisible();
    for (const share of ["占 42.9%", "占 28.6%"]) {
      await expect(quality.getByText(share, { exact: true })).toBeVisible();
    }
    await expect(quality.getByText("占 14.3%", { exact: true })).toHaveCount(2);
    await expect(quality.getByText(/全部 210 条有效发现为分母（含未评价）/)).toHaveCount(0);
    const method = quality.getByRole("button", { name: "反馈统计口径" });
    await method.click();
    await expect(quality.getByText(/全部 210 条有效发现为分母（含未评价）/)).toBeVisible();
    await method.click();
    await expect(page.getByText(/成功读取于/)).toHaveCount(0);
    await expect(page.locator(".overview-kpis small, .quality-share-caption")).toHaveCount(0);
    expect(await quality.locator(".quality-facts > div").evaluateAll((facts) => facts.every((fact) => {
      const bounds = fact.getBoundingClientRect();
      const share = fact.querySelector(".quality-fact-share")?.getBoundingClientRect();
      return share && share.left >= bounds.left && share.right <= bounds.right + 1;
    }))).toBe(true);
    await expect(quality.getByRole("link", { name: "已处理 180 条" })).toBeVisible();
    const bars = await quality.locator(".quality-bar-group").first().locator("span").evaluateAll((elements) => elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, bottom: rect.bottom, height: rect.height };
    }));
    expect(bars).toHaveLength(4);
    for (let index = 1; index < bars.length; index += 1) {
      expect(bars[index].left).toBeGreaterThan(bars[index - 1].right);
      expect(bars[index].bottom).toBeCloseTo(bars[0].bottom, 1);
    }
    expect(bars[0].height / bars[1].height).toBeCloseTo(3, 1);
    expect(bars[2].height / bars[1].height).toBeCloseTo(2, 1);
    const chartViewport = quality.getByRole("region", { name: "反馈趋势图，可横向滚动" });
    if (width <= 768) {
      const axisLeft = await quality.locator(".overview-chart-axis").evaluate((element) => element.getBoundingClientRect().left);
      await chartViewport.focus();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => chartViewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
      expect(await quality.locator(".overview-chart-axis").evaluate((element) => element.getBoundingClientRect().left)).toBeCloseTo(axisLeft, 1);
      await chartViewport.evaluate((element) => { element.scrollLeft = 0; });
    }
    await page.getByRole("button", { name: "展开问题诊断" }).click();
    await expect(page.getByRole("region", { name: "待反馈严重级别" })).toContainText("严重");
    await expect(page.getByRole("region", { name: "优化方向" })).toContainText("安全");
    await expect(page.getByRole("region", { name: "全平台运行摘要" })).toContainText("全平台");
    await expect(page.getByRole("region", { name: "最近评审" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "查看评审任务" })).toHaveAttribute("href", "/jobs?repository_id=1");
    const expand = page.getByRole("button", { name: "查看反馈数据" });
    await expand.focus();
    await page.keyboard.press("Enter");
    const dataTable = page.getByRole("table", { name: "反馈价值数据（UTC）" });
    await expect(dataTable).toBeVisible();
    await expect(dataTable.getByRole("columnheader", { name: "日期（UTC）" })).toBeVisible();
    await expect(dataTable.getByRole("columnheader", { name: /修复/ })).toHaveCount(0);
    await expect(quality.getByRole("link", { name: "查看忽略 60 条发现" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ animations: "disabled", fullPage: true, path: testInfo.outputPath(`project-overview-${width}-data.png`) });
    await page.getByRole("button", { name: "收起反馈数据" }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ animations: "disabled", fullPage: true, path: testInfo.outputPath(`project-overview-${width}.png`) });
    expect(errors).toEqual([]);
  });
}

for (const days of [7, 90]) {
  test(`反馈并排柱 ${days} 天：小数量不被未标记覆盖，零值不绘制假柱`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 1000 });
    const counts = { total: 43, helpful: 1, false_positive: 0, ignored: 2, unmarked: 40 };
    const trend = Array.from({ length: days }, (_, index) => ({
      day: new Date(Date.UTC(2026, 7, 1 + index)).toISOString().slice(0, 10),
      ...(index === 0 ? counts : { total: 0, helpful: 0, false_positive: 0, ignored: 0, unmarked: 0 }),
    }));
    await page.route("**/api/overview", (route) => route.fulfill({ json: runtime }));
    await page.route("**/api/review-effectiveness**", (route) => route.fulfill({ json: { ...snapshot, quality: { ...snapshot.quality, summary: counts, trend } } }));
    await page.goto(`/?days=${days}`);
    const chart = page.getByRole("group", { name: /四类反馈按日期并排/ });
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAccessibleName(/纵轴 0 至 40 条/);
    const heights = await chart.locator(".quality-bar-group").first().locator("span").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(heights[0]).toBeGreaterThan(4);
    expect(heights[1]).toBe(0);
    expect(heights[2] / heights[0]).toBeCloseTo(2, 1);
    expect(heights[3] / heights[0]).toBeCloseTo(40, 0);
    expect(await chart.locator(".quality-bar-group").nth(1).locator("span").evaluateAll((elements) => elements.every((element) => element.getBoundingClientRect().height === 0))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await chart.screenshot({ path: testInfo.outputPath(`grouped-feedback-${days}.png`) });
  });
}

test("项目切换统一影响所有业务图表，运行摘要仍为全平台", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/overview", (route) => route.fulfill({ json: runtime }));
  await page.route("**/api/repositories", (route) => route.fulfill({ json: [{ id: 1, name: "项目一" }, { id: 2, name: "项目二" }] }));
  const projects = [
    { ...snapshot.quality.summary, id: 1, name: "项目一", unmarked: 0 },
    { ...snapshot.quality.summary, id: 2, name: "项目二" },
  ];
  await page.route("**/api/review-effectiveness**", async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ json: { ...snapshot, quality: { ...snapshot.quality, projects } } });
  });
  await page.goto("/?days=7");
  const comparison = page.getByRole("region", { name: "项目对比" });
  const firstProject = comparison.getByRole("row").nth(1);
  await expect(firstProject).toContainText("项目二");
  await comparison.getByRole("columnheader", { name: "待反馈" }).press("Enter");
  await expect(firstProject).toContainText("项目一");
  await comparison.getByRole("link", { name: "项目一" }).click();
  await expect(page.getByRole("region", { name: "发现类别" })).toBeVisible();
  const filters = page.getByRole("region", { name: "总览筛选" });
  await filters.getByRole("combobox", { name: "项目" }).click();
  await page.getByRole("option", { name: "项目二" }).click();
  await expect(page).toHaveURL(/days=7.*repository_id=2|repository_id=2.*days=7/);
  await expect.poll(() => requests.some((url) => url.includes("repository_id=2"))).toBe(true);
  await expect(page.getByRole("region", { name: "全平台运行摘要" }).getByRole("link", { name: /查看活动任务 2 个/ })).toBeVisible();
  await page.getByRole("radiogroup", { name: "统计时间" }).getByText("近 90 天", { exact: true }).click();
  await expect(page).toHaveURL(/days=90/);
  await expect.poll(() => requests.some((url) => url.includes("days=90") && url.includes("repository_id=2"))).toBe(true);
});

test("手动刷新部分失败不把缓存停止说成当前状态，读者没有管理恢复入口", async ({ page }) => {
  let fail = false;
  await page.route("**/api/health", async (route) => route.fulfill({ status: fail ? 503 : 200, json: fail ? { detail: "合成健康失败" } : { status: "ok", worker: "stopped", auth_mode: "dev" } }));
  await page.route("**/api/overview", (route) => route.fulfill({ json: runtime }));
  await page.route("**/api/review-effectiveness**", (route) => route.fulfill({ json: snapshot }));
  await page.goto("/");
  await expect(page.getByText(/Worker 未运行，队列可能等待处理/)).toBeVisible();
  fail = true;
  const refresh = page.getByRole("button", { name: "刷新概览" });
  await refresh.click();
  await expect(page.getByText(/暂时无法确认 Worker 当前状态/)).toBeVisible();
  await expect(page.getByText(/Worker 未运行，队列可能等待处理/)).toHaveCount(0);
  await expect(page.getByText(/部分读取失败/)).toBeVisible();
  await expect(page.getByRole("region", { name: "全平台运行摘要" })).toBeVisible();
});

for (const width of [1440, 390, 320]) {
  test(`质量样本 ${width}px 保留范围与分页，失败可重试且不丢筛选`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const requests: string[] = [];
    let fail = false;
    await page.route("**/api/review-effectiveness**", (route) => route.fulfill({ json: snapshot }));
    await page.route("**/api/review-effectiveness/findings**", async (route) => {
      requests.push(route.request().url());
      const query = new URL(route.request().url()).searchParams;
      const current = Number(query.get("page") ?? 1);
      await route.fulfill({ status: fail ? 503 : 200, json: fail ? { detail: "合成样本读取失败" } : {
        total: 90, page: current, page_size: 10,
        items: Array.from({ length: 10 }, (_, index) => ({ finding_id: `j${current * 10 + index}:a1:c0`, job_id: 1, repository_id: 1, repository_name: "合成项目", source_attempt: 1, revision: 0, recovery_id: null, comment_index: 0, generated_at: "2026-10-05 00:00:00", category: "security", severity: "high", path: "src/long-file-name.ts", excerpt: `合成发现 ${current}-${index}：检查边界处理及人工反馈`, issue_id: 1, issue_status: "ignored", feedback: "helpful" })),
      } });
    });
    await page.goto("/?days=30&repository_id=1&sample_open=1&sample_feedback=helpful&sample_since=2026-10-01+00%3A00%3A00&sample_until=2026-10-31+00%3A00%3A00");
    const drawer = page.getByRole("dialog", { name: "评审质量样本" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("共 90 条发现", { exact: true })).toBeVisible();
    await expect(drawer.getByText("合成发现 1-0", { exact: false })).toBeVisible();
    expect(requests[0]).toContain("repository_id=1");
    expect(requests[0]).toContain("feedback=helpful");
    expect(requests[0]).toContain("since=2026-10-01");
    expect(await drawer.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await drawer.getByTitle("2", { exact: true }).click();
    await expect(page).toHaveURL(/sample_page=2/);
    await expect(drawer.getByText("合成发现 2-0", { exact: false })).toBeVisible();
    await page.goBack();
    await expect(page).not.toHaveURL(/sample_page=2/);
    await expect(drawer.getByText("合成发现 1-0", { exact: false })).toBeVisible();
    await page.screenshot({ fullPage: false, animations: "disabled", path: testInfo.outputPath(`quality-samples-${width}.png`) });
    fail = true;
    const severity = drawer.getByRole("combobox", { name: "样本严重级别" });
    await severity.click();
    await severity.press("ArrowDown");
    await severity.press("ArrowDown");
    await severity.press("Enter");
    await expect(drawer.getByRole("alert")).toContainText("合成样本读取失败");
    await expect(page).toHaveURL(/sample_feedback=helpful/);
    await expect(page).toHaveURL(/sample_severity=high/);
    fail = false;
    await drawer.getByRole("button", { name: "重新加载" }).click();
    await expect(drawer.getByText("共 90 条发现", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).not.toBeVisible();
    await expect(page).toHaveURL(/repository_id=1/);
    await expect(page).not.toHaveURL(/sample_open/);
    await expect(page.getByRole("link", { name: "已处理 180 条" })).toBeVisible();
  });
}

test("真实隔离 API 的反馈计数与样本下钻一致，刷新后仍可复现", async ({ page, baseURL }) => {
  expect(new URL(baseURL ?? "").port).toBe("8791");
  await page.goto("/");
  await expect(page.getByRole("radio", { name: "近 7 天" })).toBeChecked();
  const comparison = page.getByRole("region", { name: "按项目查看" });
  const projectPending = comparison.getByRole("link", { name: "验收任务项目 未反馈 1 条" });
  await expect(projectPending).toHaveAttribute("href", /sample_repository=1/);
  const scopedMetrics = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/review-effectiveness" && url.searchParams.get("repository_id") === "1";
  });
  await comparison.getByRole("link", { name: "验收任务项目", exact: true }).click();
  await expect(page).toHaveURL(/days=7&repository_id=1/);
  expect((await scopedMetrics).ok()).toBe(true);
  const chart = page.getByRole("region", { name: "评审趋势双轴图" });
  await expect(chart.getByRole("button", { name: /750,000/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "文件评审覆盖" })).toContainText("1 / 2 个应审文件");
  const feedback = page.getByRole("region", { name: "评审反馈", exact: true });
  const pending = feedback.getByRole("link", { name: "未反馈 1 条" });
  await expect(pending).toHaveAttribute("href", /repository_id=1/);
  const sampleRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/review-effectiveness/findings");
  await pending.focus();
  await page.keyboard.press("Enter");
  const { searchParams } = new URL((await sampleRequest).url());
  expect(searchParams.get("repository_id")).toBe("1");
  expect(searchParams.get("feedback")).toBe("unmarked");
  for (const key of ["since", "until"]) expect(searchParams.get(key)).toBeTruthy();
  const samples = page.getByRole("dialog", { name: "评审质量样本" });
  await expect(samples.getByText("共 1 条发现")).toBeVisible();
  const category = samples.getByRole("combobox", { name: "样本类别" });
  await category.click();
  const options = page.getByRole("option");
  await expect(options).toHaveCount(2);
  await options.nth(1).click();
  await expect(page).toHaveURL(/sample_category=/);
  await expect(samples.getByText("共 1 条发现")).toBeVisible();
  await expect(samples.getByRole("link", { name: "查看任务 #1" })).toHaveText("示例发现");
  await samples.getByRole("button", { name: "关闭" }).click();
  await expect(samples).toBeHidden();
  await expect(page).toHaveURL(/\/\?days=7&repository_id=1$/);
  await expect(pending).toBeFocused();

  const put = await page.request.put("/api/jobs/1/feedback/0", { data: { verdict: "helpful" } });
  expect(put.status()).toBe(200);
  try {
    await page.goto("/?days=7&repository_id=1");
    await page.getByRole("link", { name: "验收任务项目 有帮助 1 条" }).click();
    const drawer = page.locator(".page");
    await expect(drawer.getByText("共 1 条发现", { exact: true })).toBeVisible();
    await expect(drawer.getByText("示例发现", { exact: true })).toBeVisible();
    await page.reload();
    await expect(drawer.getByText("共 1 条发现", { exact: true })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "任务 #1", exact: true })).toHaveAttribute("href", "/jobs/1#job-result");
    await drawer.getByRole("button", { name: "示例发现", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "评审发现详情" })).toContainText("j1:a1:c0");
    await expect(page).toHaveURL(/repository_id=1/);
  } finally {
    expect((await page.request.delete("/api/jobs/1/feedback/0")).status()).toBe(200);
  }
});

test("首页自动加载反馈明细，资源失败时汇总可用且能刷新恢复", async ({ page }) => {
  let requests = 0;
  await page.route(/\/assets\/QualityOverview-[^/]+\.js$/, (route) => {
    requests++;
    return route.abort();
  });
  await page.goto("/");
  const projects = page.getByRole("region", { name: "按项目查看" });
  await expect(projects).toBeVisible();
  await expect(page.getByText("明细加载失败。")).toBeVisible();
  await expect(projects).toBeVisible();
  expect(requests).toBe(1);
  await page.unroute(/\/assets\/QualityOverview-[^/]+\.js$/);
  await page.getByRole("button", { name: "刷新页面", exact: true }).click();
  await expect(page.getByRole("region", { name: "发现反馈与处置明细" })).toBeVisible();
});

for (const width of [1440, 390, 320]) {
  test(`反馈优先总览 ${width}px 展示四项指标，失败下钻保留范围`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const names = ["供应链", "中台 Web", "景云销", "中台 App", "招投标 Web", "游戏化平台", "品牌管理", "招投标 App"];
    const projects = names.map((name, index) => ({ ...snapshot.projects[0], id: index + 1, name, published: 22 - index }));
    const counts = names.map((name, index) => ({ id: index + 1, name, total: 46 - index * 5,
      helpful: 24 - index * 3, false_positive: 2, ignored: 3, unmarked: 17 - index * 2 }));
    const rates = [94, 86, 83, 71, 92];
    const ratioKeys = ["completion", "publication", "helpful", "feedback", "coverage"];
    const ratios = (offset: number) => Object.fromEntries(ratioKeys.map((key, index) => {
      const scale = key === "coverage" ? 2 : 1;
      return [key, { numerator: scale * (rates[index] + offset), denominator: scale * 100 }];
    }));
    await page.route(/\/api\/review-effectiveness\?/, (route) => route.fulfill({ json: {
      ...snapshot, days: 7, projects, quality: { ...snapshot.quality, projects: counts,
        categories: ["correctness", "security", "reliability", "maintainability", "other"].map((name, index) => ({ name, unmarked: 15 - index * 3 })),
      },
      dashboard: {
        current: ratios(0), previous: ratios(-2),
        publication_counts: { sent: 86, failed: 4, unlinked: 10 },
        coverage: { covered: 184, pending: 16, waived: 4, unknown_jobs: 0 },
        failures: [{ key: "timeout", label: "评审超时", count: 4 }, { key: "git", label: "Git 准备失败", count: 3 }, { key: "ocr_failed", label: "评审命令失败", count: 1 }],
        timings: [{ key: "queue", samples: 18, p50: 180, p90: 1080 }, { key: "execution", samples: 18, p50: 720, p90: 2280 }, { key: "elapsed", samples: 18, p50: 1020, p90: 3300 }],
        trend: [8, 14, 22, 30, 28, 18, 13].map((queued, index) => ({ day: `2026-10-0${index + 1}`, queued, completed: queued - 2,
          findings: queued + 2, tokens: queued * 54_000, unknown_runs: index === 5 ? 1 : 0 })),
      },
    } }));
    await page.route("**/api/overview", (route) => route.fulfill({ json: runtime }));
    await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", worker: "running", auth_mode: "dev" } }));
    let failureQuery: URLSearchParams | undefined;
    await page.route("**/api/review-effectiveness/failures?**", (route) => {
      failureQuery = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: { total: 4, items: [{ id: 3, repository_name: "供应链", label: "评审超时", finished_at: "2026-10-21 06:00:00" }] } });
    });
    await page.route("**/api/review-effectiveness/publication-failures?**", (route) => {
      const window = new URL(route.request().url()).searchParams;
      expect(window.get("since")).toBe(snapshot.quality.since);
      expect(window.get("until")).toBe(snapshot.quality.until);
      return route.fulfill({ json: { total: 4, items: [{ id: 14, job_id: 9, attempt_number: 2, comment_index: 3, created_at: snapshot.quality.since }] } });
    });
    await page.goto("/");
    const feedback = page.getByRole("region", { name: "评审反馈", exact: true });
    await expect(feedback.getByText("210 条有效发现")).toBeVisible();
    await expect(feedback.getByRole("link")).toHaveCount(4);
    await expect(feedback.getByText("42.9%", { exact: true })).toBeVisible();
    await expect(feedback.getByRole("link", { name: "误报 30 条" })).toHaveAttribute("href", /feedback=false_positive/);
    const projectsTable = page.getByRole("region", { name: "按项目查看" }).getByRole("table");
    await expect(projectsTable.getByRole("columnheader", { name: "未反馈" })).toHaveAttribute("aria-sort", "descending");
    await expect(projectsTable.getByRole("rowheader").first()).toHaveText("供应链");
    await projectsTable.getByRole("columnheader", { name: "未反馈" }).press("Enter");
    await expect(projectsTable.getByRole("rowheader").first()).toHaveText("招投标 App");
    const runtimeSection = page.getByRole("region", { name: "评审运行情况" });
    await expect(runtimeSection.getByRole("region", { name: "评审趋势", exact: true })).toBeVisible();
    const details = page.getByRole("region", { name: "发现反馈与处置明细" });
    await expect(details).toBeVisible();
    await expect(page.getByRole("region", { name: "项目数据", exact: true }).locator(":scope > section").getByRole("heading", { level: 2 })).toHaveText([
      "评审反馈", "按项目查看", "发现反馈与处置明细", "评审运行情况",
    ]);
    await expect(page.getByRole("button", { name: /评审运行情况|发现反馈与处置明细/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ fullPage: true, animations: "disabled", path: testInfo.outputPath(`feedback-dashboard-${width}.png`) });
    const failures = page.getByRole("link", { name: /8 个评审任务失败/ });
    await failures.click();
    await expect(page.getByRole("dialog", { name: "失败评审任务" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(failures).toBeFocused();
    await expect(page.getByRole("button", { name: /评审完成率 94.0%/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "处理时长" })).toContainText("55 分");
    await expect(page.getByText("1 次执行缺少 Token 用量记录", { exact: false })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const reason = page.getByRole("link", { name: "评审超时 4 条，查看明细" });
    await reason.focus();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", { name: "评审超时" });
    await expect(drawer.getByRole("link", { name: "#3" })).toHaveAttribute("href", "/jobs/3");
    expect(failureQuery?.get("reason")).toBe("timeout");
    expect(failureQuery?.get("since")).toBe(snapshot.quality.since);
    expect(failureQuery?.get("until")).toBe(snapshot.quality.until);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(reason).toBeFocused();
    const rate = page.getByRole("button", { name: /评论发布率 86.0%/ });
    await rate.click();
    const failed = page.getByRole("link", { name: "查看 4 条发布失败评论" });
    await rate.press("Tab");
    await expect(failed).toBeFocused();
    await page.keyboard.press("Enter");
    const publications = page.getByRole("dialog", { name: "评论发布失败" });
    await expect(publications.getByText("共 4 条发布失败评论")).toBeVisible();
    await expect(publications.getByRole("link", { name: "#9" })).toHaveAttribute("href", "/jobs/9#job-result");
    await page.keyboard.press("Escape");
    await expect(publications).toBeHidden();
    await expect(rate).toBeFocused();
    expect(errors).toEqual([]);
  });
}
