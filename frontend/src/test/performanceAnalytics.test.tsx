/** @description 验证运行监控「性能分析」诊断面板渲染体检指标、阶段拆解、最慢任务链接与系统健康快照。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DesignProvider } from "../app/DesignProvider";
import { PerformanceAnalyticsPanel } from "../pages/operations/PerformanceAnalyticsPanel";

const samplePayload = {
  window: "7d",
  generated_at: "2026-12-10 03:30:00",
  summary: {
    total_jobs: 120,
    completed_jobs: 114,
    failed_jobs: 6,
    failure_rate: 0.05,
    retried_jobs: 12,
    retry_rate: 0.1,
    rate_limited_jobs: 4,
    e2e_p50_seconds: 130,
    e2e_p95_seconds: 510,
    e2e_samples: 114,
    queue_p50_seconds: 1,
    queue_p95_seconds: 95,
    queue_samples: 120,
    execution_p50_seconds: 125,
    execution_p95_seconds: 480,
    execution_samples: 114,
    total_tokens: 45000000,
    total_costs: [{ currency: "USD", total: "92.456000" }],
  },
  stage_breakdown: [
    { key: "queue", label: "排队等待", avg_seconds: 15, p50_seconds: 1, p95_seconds: 95, share: 0.08, samples: 114 },
    { key: "git_prepare", label: "Git 与变更准备", avg_seconds: 18, p50_seconds: 15, p95_seconds: 40, share: 0.1, samples: 114 },
    { key: "model_review", label: "AI 模型推理", avg_seconds: 145, p50_seconds: 120, p95_seconds: 440, share: 0.8, samples: 114 },
    { key: "post_process", label: "校验与收尾", avg_seconds: 4, p50_seconds: 3, p95_seconds: 10, share: 0.02, samples: 114 },
  ],
  bottleneck: "耗时主要集中在 AI 模型推理（占 80%），可优先排查下方最慢任务是否存在大文件、未排除目录或上游模型限流。",
  slowest_jobs: [
    {
      job_id: 1132,
      repository_id: 3,
      repository_name: "digitizing_web",
      source: "premerge",
      mr_iid: 7166,
      status: "complete",
      total_seconds: 388,
      queue_seconds: 2,
      execution_seconds: 386,
      slowest_stage: "model_review",
      slowest_stage_label: "AI 模型推理",
      slowest_stage_seconds: 358,
      attempts: 2,
      tokens: 682000,
      cost: { currency: "USD", total: "1.425600" },
      created_at: "2026-12-10 03:21:13",
    },
  ],
  system_health: {
    api: {
      sample_count: 320,
      p50_ms: 28,
      p95_ms: 142,
      slow_count: 2,
      slow_threshold_ms: 500,
      slow_routes: [
        { route: "GET /api/jobs", count: 80, p50_ms: 42, p95_ms: 142, max_ms: 610, slow_count: 2 },
      ],
    },
    database: {
      connections_active: 17,
      connections_max: 100,
      size_bytes: 51797015,
      top_tables: [{ name: "review_jobs", rows: 686, size_bytes: 7127040 }],
    },
    workers: {
      active_nodes: 2,
      model_concurrency_limit: 2,
      running_jobs: 1,
      queued_jobs: 0,
    },
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("性能分析诊断面板", () => {
  it("渲染体检指标、阶段拆解、最慢任务直达链接与系统健康快照，并支持切换时间窗", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify(samplePayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <DesignProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/operations?tab=performance"]}>
            <PerformanceAnalyticsPanel token="session:test" active />
          </MemoryRouter>
        </QueryClientProvider>
      </DesignProvider>,
    );

    expect(await screen.findByText("全链路耗时拆解")).toBeInTheDocument();
    expect(screen.getByText(/耗时主要集中在 AI 模型推理/)).toBeInTheDocument();
    const jobLink = screen.getByRole("link", { name: "digitizing_web #1132" });
    expect(jobLink).toHaveAttribute("href", "/jobs/1132");
    expect(screen.getByText("17 / 100")).toBeInTheDocument();
    expect(screen.getByText("GET /api/jobs")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByText("近 24 小时"));
    await waitFor(() => {
      expect(urls.some((u) => u.includes("window=24h"))).toBe(true);
    });
  });
});
