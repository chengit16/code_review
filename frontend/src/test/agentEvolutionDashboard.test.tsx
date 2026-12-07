/** @description 验证追平度与自动进化看板的指标展示、Skill Diff 抽屉及待观察池交互。 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App as AntApp } from "antd";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, test, vi } from "vitest";

import * as evolutionApi from "../api/agentEvolution";
import { AgentEvolutionDashboard } from "../pages/agentCapabilities/AgentEvolutionDashboard";

function renderDashboard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AntApp>
        <MemoryRouter>
          <AgentEvolutionDashboard token="test-token" />
        </MemoryRouter>
      </AntApp>
    </QueryClientProvider>,
  );
}

describe("AgentEvolutionDashboard", () => {
  test("展示语义召回率、四维漏报归因、Skill Diff 抽屉与待观察池", async () => {
    vi.spyOn(evolutionApi, "getEvolutionDashboard").mockResolvedValue({
      days: 30,
      default_scheme_id: 2,
      default_scheme_name: "自动进化方案 20261207",
      matched_positive: 12,
      missed_positive: 4,
      negative_guard: 3,
      clean_silent: 8,
      semantic_recall_rate: 0.75,
      undigested_missing_skill: 3,
      pending_observation_count: 1,
      attribution: {
        missing_skill: 2,
        truncated_budget: 1,
        missing_cross_file_context: 0,
        project_specific: 1,
      },
      trend: [],
      performance: {
        completed_shadow_runs: 18,
        failed_shadow_runs: 1,
        avg_shadow_elapsed_seconds: 14.2,
        total_shadow_tokens: 95000,
        today_evolution_tokens: 4200,
      },
      finetuning: {
        sft_positive_count: 16,
        clean_silent_count: 8,
        dpo_negative_count: 3,
        sft_target: 1500,
        dpo_target: 500,
        ready: false,
      },
      recent_runs: [
        {
          id: 9,
          trigger_source: "scheduled",
          window_since: "2026-11-07 00:00:00",
          window_until: "2026-12-07 00:00:00",
          basis_scheme_id: 1,
          candidate_scheme_id: 2,
          status: "published",
          reason: "gates_passed",
          sample_summary: {},
          skill_diff: [],
          gate_metrics: {
            missed_total: 3,
            missed_repaired: 3,
            anchor_retention_rate: 1.0,
            extra_findings_verified_rate: 0.9,
          },
          token_usage: {},
          started_at: "2026-12-07 02:00:00",
          finished_at: "2026-12-07 02:01:30",
        },
      ],
    });

    vi.spyOn(evolutionApi, "getEvolutionRunDetail").mockResolvedValue({
      id: 9,
      trigger_source: "scheduled",
      window_since: "2026-11-07 00:00:00",
      window_until: "2026-12-07 00:00:00",
      basis_scheme_id: 1,
      candidate_scheme_id: 2,
      status: "published",
      reason: "gates_passed",
      sample_summary: {},
      skill_diff: [
        {
          action: "add",
          before_skill_id: null,
          after_skill_id: 11,
          before: null,
          after: {
            name: "Python 事务回滚检查",
            pattern: "*.py",
            body: "检查异常路径是否回滚事务，排除上下文管理器自动回滚场景。",
          },
          rationale: "覆盖 3 条事务未回滚漏报",
        },
      ],
      gate_metrics: {
        missed_total: 3,
        missed_repaired: 3,
        anchor_retention_rate: 1.0,
        extra_findings_verified_rate: 0.9,
      },
      token_usage: {},
      started_at: "2026-12-07 02:00:00",
      finished_at: "2026-12-07 02:01:30",
      replays: [],
    });

    vi.spyOn(evolutionApi, "getEvolutionSamples").mockResolvedValue([
      {
        id: 101,
        job_id: 55,
        repository_id: 1,
        repository_name: "核心支付仓库",
        mr_group_key: "repo:1:mr:8",
        base_sha: "aaaa",
        head_sha: "bbbb",
        source_attempt_id: 7,
        agent_review_id: 3,
        scheme_id: 1,
        sample_role: "missed_positive",
        ocr_finding_id: "j55:a1:c0",
        agent_finding_index: null,
        match_verdict: "missed",
        miss_category: "project_specific",
        generalization_status: "pending_observation",
        abstracted_pattern: "私有表字段命名口径",
        judge_confidence: 0.9,
        judge_rationale: "强单项目口径不入全局池",
        path: "svc/pay.py",
        line: 70,
        created_at: "2026-12-07 01:00:00",
        updated_at: "2026-12-07 01:00:00",
      },
    ]);

    const user = userEvent.setup();
    renderDashboard();

    expect(await screen.findByText("75.0%")).toBeVisible();
    expect(screen.getByText("已达进化门槛")).toBeVisible();
    expect(screen.getByText("缺通用 Skill")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /详\s*情/ }));
    expect(await screen.findByText("Python 事务回滚检查")).toBeVisible();
    expect(screen.getByRole("button", { name: /一键回滚至 #1/ })).toBeVisible();

    await user.click(screen.getByRole("button", { name: /待观察池 \(1\)/ }));
    await waitFor(() => expect(screen.getByText("核心支付仓库")).toBeVisible());
    expect(screen.getByText("私有表字段命名口径")).toBeVisible();
  });
});
