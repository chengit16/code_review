/** @description 验证三种价值反馈互斥、可撤销且不混入问题处置；只使用合成发现。 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type { ReviewJobDetail } from "../api/types";
import { DesignProvider } from "../app/DesignProvider";
import { FindingsPanel } from "../pages/FindingsPanel";

function renderFindings(feedback: ReviewJobDetail["feedback"], issueStatuses: ReviewJobDetail["issue_statuses"], pending = false, canEdit = true) {
  const onFeedback = vi.fn();
  render(<DesignProvider><MemoryRouter><FindingsPanel comments={[{ path: "app.py", content: "合成发现" }]}
    feedback={feedback} issueIds={{ 0: 42 }} issueStatuses={issueStatuses}
    status="complete" coverageWaived={false} pending={pending} canEdit={canEdit} onFeedback={onFeedback} /></MemoryRouter></DesignProvider>);
  return onFeedback;
}

describe("发现价值反馈", () => {
  it("有帮助与撤销按已保存反馈更新处理状态，不由关联问题修复状态推断，未处置 open 问题不强推链接", () => {
    const props = { comments: [{ path: "app.py", content: "合成发现" }], issueIds: { 0: 42 },
      status: "complete", coverageWaived: false, pending: false, onFeedback: vi.fn() };
    const show = (feedback: ReviewJobDetail["feedback"], status: "open" | "fixed") =>
      <MemoryRouter><FindingsPanel {...props} feedback={feedback} issueStatuses={{ 0: status }} /></MemoryRouter>;
    const view = render(show({}, "fixed"));
    expect(screen.getByLabelText("发现 1 的处理状态")).toHaveTextContent("待处理");
    expect(screen.getByRole("link", { name: "跟进问题 #42" })).toBeVisible();
    view.rerender(show({ 0: "helpful" }, "open"));
    expect(screen.getByLabelText("发现 1 的处理状态")).toHaveTextContent("已处理");
    expect(screen.queryByRole("link", { name: "跟进问题 #42" })).not.toBeInTheDocument();
    view.rerender(show({}, "open"));
    expect(screen.getByLabelText("发现 1 的处理状态")).toHaveTextContent("待处理");
  });

  it("已处理和待处理筛选按三类反馈判断，兼容旧直达 open 不再按问题状态筛选", async () => {
    render(<DesignProvider><MemoryRouter><FindingsPanel comments={Array.from({ length: 5 }, (_, index) => ({ path: `${index}.py`, content: "合成发现" }))}
      feedback={{ 0: "helpful", 1: "false_positive", 2: "ignored", 3: "fixed" }}
      issueStatuses={{ 0: "open", 1: "open", 2: "open", 3: "fixed", 4: "fixed" }}
      status="complete" coverageWaived={false} pending={false} onFeedback={vi.fn()} initialIssueState="open" /></MemoryRouter></DesignProvider>);
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.getByRole("article", { name: "发现 4" })).toBeVisible();
    expect(screen.getByRole("article", { name: "发现 5" })).toBeVisible();
    await userEvent.click(screen.getByRole("combobox", { name: "发现的处理状态" }));
    await userEvent.click(screen.getByRole("option", { name: "已处理" }));
    expect(screen.getAllByRole("article")).toHaveLength(3);
    for (const index of [1, 2, 3]) expect(screen.getByRole("article", { name: `发现 ${index}` })).toBeVisible();
    await userEvent.click(screen.getByRole("combobox", { name: "发现的处理状态" }));
    await userEvent.click(screen.getByRole("option", { name: "全部处理状态" }));
    expect(screen.getAllByRole("article")).toHaveLength(5);
  });

  it.each(["helpful", "false_positive", "ignored"] as const)("只选中一个反馈且再次点击可撤销：%s", async (verdict) => {
    const onFeedback = renderFindings({ 0: verdict }, { 0: "fixed" });
    expect(screen.getByLabelText("发现 1 的处理状态")).toHaveTextContent("已处理");
    const group = within(screen.getByRole("group", { name: "发现 1 的反馈" }));
    expect(group.getAllByRole("button")).toHaveLength(3);
    expect(group.getAllByRole("button", { pressed: true })).toHaveLength(1);
    expect(group.queryByRole("button", { name: "已修复" })).not.toBeInTheDocument();
    await userEvent.click(group.getByRole("button", { pressed: true }));
    expect(onFeedback).toHaveBeenLastCalledWith(0, null);
    expect(screen.getByRole("link", { name: "跟进问题 #42" })).toBeVisible();
  });

  it("新反馈只提交价值选择，不改变已处置问题入口；误报需通过弹窗填写理由", async () => {
    const onFeedback = renderFindings({}, { 0: "ignored" });
    const user = userEvent.setup();
    for (const [label, verdict] of [["已采纳", "helpful"], ["暂不处理", "ignored"]]) {
      await user.click(screen.getByRole("button", { name: label }));
      expect(onFeedback).toHaveBeenLastCalledWith(0, verdict);
      expect(screen.getByRole("link", { name: "跟进问题 #42" })).toBeVisible();
    }
    // 点击误报打开弹窗，空理由或过短理由阻止提交
    await user.click(screen.getByRole("button", { name: "误报" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("标记为误报");
    await user.click(within(dialog).getByRole("button", { name: "确认误报" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("请至少填写 2 个字的误报理由");
    expect(onFeedback).toHaveBeenCalledTimes(2);
    // 取消不提交
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(onFeedback).toHaveBeenCalledTimes(2);
    // 填写理由后确认提交
    await user.click(screen.getByRole("button", { name: "误报" }));
    const dialog2 = await screen.findByRole("dialog");
    await user.type(within(dialog2).getByRole("textbox", { name: "误报理由" }), "  上下文已做空值校验  ");
    await user.click(within(dialog2).getByRole("button", { name: "确认误报" }));
    expect(onFeedback).toHaveBeenLastCalledWith(0, "false_positive", "上下文已做空值校验");
    expect(screen.getByRole("link", { name: "跟进问题 #42" })).toBeVisible();
  });

  it("历史修复标记不作为价值反馈选中，并归入未评价筛选", async () => {
    renderFindings({ 0: "fixed" }, { 0: "fixed" });
    expect(screen.getByLabelText("发现 1 的处理状态")).toHaveTextContent("待处理");
    expect(screen.getByText(/旧版“已修复”标记不计入价值评价/)).toBeVisible();
    expect(screen.getByRole("group").querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
    expect(screen.getByRole("link", { name: "跟进问题 #42" })).toBeVisible();
    await userEvent.click(screen.getByRole("combobox", { name: "发现的反馈" }));
    await userEvent.click(screen.getByText("未评价", { exact: true }));
    expect(screen.getByRole("article", { name: "发现 1" })).toBeVisible();
  });

  it("保存时禁用，读者不显示反馈按钮", () => {
    renderFindings({}, { 0: "open" }, true);
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  });

  it("只读用户保留已处置问题入口", () => {
    renderFindings({}, { 0: "fixed" }, false, false);
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "跟进问题 #42" })).toBeVisible();
  });

  it("误报反馈提供沉淀到评审规则入口，展示已存误报理由并优先带入规则草稿", () => {
    render(<DesignProvider><MemoryRouter><FindingsPanel
      comments={[{ path: "src/app.py", start_line: 42, content: "问题描述：误判空指针" }]}
      feedback={{ 0: "false_positive" }}
      feedbackReasons={{ 0: "上游网关已保证非空" }}
      status="complete"
      coverageWaived={false}
      pending={false}
      canEdit
      repositoryId={7}
      commitUrl="https://gitlab.example.com/team/repo/-/commit/abcdef123456"
      commitSha="abcdef123456"
      onFeedback={vi.fn()}
    /></MemoryRouter></DesignProvider>);
    expect(screen.getByText("上游网关已保证非空")).toBeVisible();
    const codeLink = screen.getByRole("link", { name: "src/app.py:42" });
    expect(codeLink).toHaveAttribute("href", "https://gitlab.example.com/team/repo/-/blob/abcdef123456/src/app.py#L42");
    const ruleLink = screen.getByRole("link", { name: "沉淀到评审规则 →" });
    expect(ruleLink.getAttribute("href")).toContain("/review-rules?");
    expect(ruleLink.getAttribute("href")).toContain("repository=7");
    expect(ruleLink.getAttribute("href")).toContain("draft_path=src%2Fapp.py");
    expect(ruleLink.getAttribute("href")).toContain(encodeURIComponent("避免以下误报：上游网关已保证非空"));
  });

  it("发现卡片默认展开详细依据，并支持手动收起", async () => {
    render(<DesignProvider><MemoryRouter><FindingsPanel
      comments={[{
        path: "src/app.ts",
        content: "问题描述：使用宽松比较\n触发条件：输入为空\n代码依据：a != null\n实际后果：不符合规范\n修复建议：改用 !== null",
      }]}
      feedback={{}}
      status="complete"
      coverageWaived={false}
      pending={false}
      onFeedback={vi.fn()}
    /></MemoryRouter></DesignProvider>);
    expect(screen.getByText("触发条件")).toBeVisible();
    expect(screen.getByText("代码依据")).toBeVisible();
    expect(screen.getByRole("button", { name: "收起详细依据" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "收起全部依据" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "收起详细依据" }));
    expect(screen.queryByText("触发条件")).not.toBeInTheDocument();
  });

  it("普通研发可见价值反馈按钮，但不显示管理员专用的沉淀规则入口", () => {
    render(<DesignProvider><MemoryRouter><FindingsPanel
      comments={[{ path: "src/app.py", start_line: 10, content: "问题描述：空指针风险" }]}
      feedback={{ 0: "false_positive" }}
      status="complete"
      coverageWaived={false}
      pending={false}
      canEdit={false}
      canFeedback
      repositoryId={7}
      onFeedback={vi.fn()}
    /></MemoryRouter></DesignProvider>);
    expect(screen.getByRole("button", { name: "已采纳" })).toBeVisible();
    expect(screen.getByRole("button", { name: "误报" })).toBeVisible();
    expect(screen.getByRole("button", { name: "暂不处理" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "沉淀到评审规则 →" })).not.toBeInTheDocument();
  });
});
