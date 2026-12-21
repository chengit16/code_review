/** @description 全局列表五档视口、长文本、键盘、真实历史分页验收；只连接临时服务。 */
import { expect, test } from "@playwright/test";

for (const width of [1440, 1280, 768, 390, 320]) {
  test(`统一列表在 ${width}px 保留核心事实且不产生页面横向溢出`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const pages = [
      ["/jobs", "评审任务"], ["/issues", "历史问题与修复记录"], ["/findings", "评审发现"], ["/premerge", "评审任务"], ["/events", "合并事件"],
      ["/repositories", "项目配置"], ["/settings", "系统设置"], ["/feishu", "系统设置"], ["/config-history", "配置历史"], ["/users", "系统设置"],
    ];
    for (const [path, heading] of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, level: 1, exact: true })).toBeVisible();
      const settingsList = path === "/settings" ? "模型配置列表" : path === "/feishu" ? "飞书通道列表" : null;
      if (settingsList) {
        await expect(page.getByRole("region", { name: settingsList })).toBeVisible();
      } else if (path === "/users") {
        await expect(page.getByRole("heading", { name: "账号", level: 2, exact: true })).toBeVisible();
      } else {
        await expect(page.locator(".compact-list-table, .jobs-table").first()).toBeVisible();
      }
      await expect(page.locator(".ant-spin-spinning")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
      if (path === "/premerge") {
        await expect(page).toHaveURL("/jobs?source=premerge");
        await expect(page.getByRole("button", { name: "移除来源筛选" })).toBeVisible();
      }
      await expect(page.locator(".ant-spin-spinning")).toHaveCount(0);
      if ([1440, 320].includes(width)) await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`${path.split("?")[0].slice(1)}-${width}.png`) });
    }
    expect(errors).toEqual([]);
  });
}

test("配置历史全量分页访问百条以外版本，未知与密钥保持安全", async ({ page }) => {
  // 仅插入合成配置版本；分页请求真正走后端，不由前端切最近百条。
  const repo = (await (await page.request.get("/api/repositories")).json())[0];
  for (let index = 0; index < 102; index += 1) {
    expect((await page.request.patch(`/api/repositories/${repo.id}`, { data: { name: `历史验收-${index}` } })).ok()).toBe(true);
  }
  await page.goto(`/config-history?object_id=${repo.id}&page_size=100&page=2`);
  await expect(page.getByText(/第 2 \/ 2 页/)).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "新增" })).toBeVisible();
  await page.getByRole("row").filter({ hasText: "新增" }).getByRole("button", { name: /#1/ }).click();
  const expand = page.getByRole("button", { name: /展开其余 \d+ 个字段/ });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".history-diff tbody tr")).toHaveCount(4);
  await expand.click();
  await expect(page.locator(".review-evidence")).toContainText("凭据已变更，明文不回显");
  await expect(page.locator(".review-evidence")).not.toContainText("synthetic-http-token");
  await page.getByRole("row").filter({ hasText: "修改" }).first().click();
  await page.getByRole("row").filter({ hasText: "新增" }).click();
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  // 恢复原名称，避免影响其他套件定位；不执行历史恢复或外部连接。
  expect((await page.request.patch(`/api/repositories/${repo.id}`, { data: { name: repo.name } })).ok()).toBe(true);
});
