/** @description 全站说明精简回归；仅访问隔离服务，核对标题、核心控件与三档视口，不调用真实外部服务。 */
import { expect, test } from "@playwright/test";

for (const width of [1440, 390, 320]) {
  test(`全站 ${width}px 用标题与控件表达常用操作`, async ({ page }, testInfo) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const routes = [
      ["/", "项目总览", "刷新概览"],
      ["/jobs", "评审任务", "刷新任务"],
      ["/findings", "评审发现", "刷新发现"],
      ["/issues", "历史问题与修复记录", "刷新问题"],
      ["/events", "合并事件", "刷新事件"],
      ["/repositories", "项目配置", "添加仓库"],
      ["/settings", "系统设置", "新增模型"],
      ["/settings?tab=feishu", "系统设置", "新增飞书配置"],
      ["/settings?tab=rules", "评审规则", "保存规则"],
      ["/users", "系统设置", "添加管理员"],
      ["/operations", "运行监控", "刷新当前视图"],
      ["/operations?tab=performance", "运行监控", "刷新当前视图"],
      ["/operations?tab=alerts", "运行监控", "刷新当前视图"],
      ["/operations?tab=maintenance", "运行监控", "刷新当前视图"],
      ["/onboarding", "项目接入清单", "返回项目配置"],
    ];
    for (const [index, [route, heading, action]] of routes.entries()) {
      await page.goto(route);
      await expect(page.getByRole("heading", { name: heading, level: 1, exact: true })).toBeVisible();
      const control = page.getByRole(route === "/onboarding" ? "link" : "button", { name: action, exact: true });
      await expect(control).toBeVisible();
      if (action.startsWith("刷新")) {
        await expect(control).toHaveText("");
        if (width < 600) expect((await control.boundingBox())?.width).toBeGreaterThanOrEqual(44);
      }
      await expect(page.locator(".page-header > div > p")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), route).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`page-${index}-${width}.png`), animations: "disabled" });
    }
    await page.goto("/");
    await expect(page.getByRole("region", { name: "评审反馈", exact: true })).toBeVisible();
    await expect(page.getByText(/成功读取于|评审价值、反馈质量|悬停、聚焦或点击/)).toHaveCount(0);
    await expect(page.locator(".overview-kpis small, .quality-share-caption")).toHaveCount(0);
    await expect(page.getByLabel("反馈趋势图例", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`overview-clean-${width}.png`), animations: "disabled", fullPage: true });
    expect(errors).toEqual([]);
  });
}

test("320px 下任务页的刷新和相邻任务仍可通过键盘操作", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/jobs");
  const heading = page.getByRole("heading", { name: "评审任务", exact: true });
  const refresh = page.getByRole("button", { name: "刷新任务", exact: true });
  await expect(refresh).toBeVisible();
  await expect(page.getByRole("link", { name: "查看任务 2", exact: true })).toBeVisible();
  const headingBox = await heading.boundingBox();
  const refreshBox = await refresh.boundingBox();
  expect(headingBox).not.toBeNull();
  expect(refreshBox).not.toBeNull();
  expect(refreshBox?.y).toBeLessThan((headingBox?.y ?? 0) + (headingBox?.height ?? 0));
  await page.screenshot({ path: testInfo.outputPath("jobs-320.png"), animations: "disabled" });
  await refresh.focus();
  await expect(page.getByRole("tooltip", { name: "刷新任务" })).toBeVisible();
  const request = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/task-search");
  await page.keyboard.press("Enter");
  await request;

  await page.goto("/jobs/2?page=2&page_size=2&mr_iid=8&target_branch=main");
  const previous = page.getByRole("button", { name: "上一条", exact: true });
  const next = page.getByRole("button", { name: "下一条", exact: true });
  const back = page.getByRole("link", { name: "返回任务列表" });
  await expect(previous).toBeEnabled();
  await expect(next).toBeDisabled();
  await expect(previous).toHaveText("");
  const previousBox = await previous.boundingBox();
  expect(previousBox?.height).toBeGreaterThanOrEqual(44);
  expect(previousBox?.y).toBeCloseTo((await back.boundingBox())?.y ?? 0, 0);
  await page.screenshot({ path: testInfo.outputPath("job-detail-320.png"), animations: "disabled" });
  await previous.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/jobs\/4\?page=2&page_size=2&mr_iid=8&target_branch=main$/);
});
