/** @description 验证耗时与费用页过滤无样本无效行并将金额精简为两位小数。 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { DesignProvider } from "../app/DesignProvider";
import { ReviewPerformance } from "../pages/ReviewPerformance";
import type { PerformanceGroup } from "../api/reviewExecution";

const sampleGroups: PerformanceGroup[] = [
  {
    repository_id: 2,
    status: "complete",
    size_bucket: "0-50",
    count: 58,
    execution_p50_seconds: 53,
    execution_p95_seconds: 547,
    execution_samples: 56,
    queue_p50_seconds: 0,
    queue_p95_seconds: 159,
    queue_samples: 58,
    timeout_count: 0,
    timeout_rate: 0,
    retry_count: 2,
    known_tokens: 8831770,
    unknown_usage_count: 0,
    known_costs: [{ currency: "USD", total: "18.104732" }],
  },
  {
    repository_id: 3,
    status: "cancelled",
    size_bucket: "0-50",
    count: 2,
    execution_p50_seconds: null,
    execution_p95_seconds: null,
    execution_samples: 0,
    queue_p50_seconds: 0,
    queue_p95_seconds: 0,
    queue_samples: 2,
    timeout_count: 0,
    timeout_rate: 0,
    retry_count: 0,
    known_tokens: 0,
    unknown_usage_count: 2,
    known_costs: [],
  },
  {
    repository_id: 5,
    status: "partial",
    size_bucket: "0-50",
    count: 1,
    execution_p50_seconds: null,
    execution_p95_seconds: null,
    execution_samples: 0,
    queue_p50_seconds: 0,
    queue_p95_seconds: 1,
    queue_samples: 1,
    timeout_count: 0,
    timeout_rate: 0,
    retry_count: 0,
    known_tokens: 200505,
    unknown_usage_count: 0,
    known_costs: [{ currency: "USD", total: "0.416394" }],
  },
];

describe("耗时与费用视图", () => {
  it("隐藏无有效样本且无 Token 消耗的行，并将费用格式化为两位小数", () => {
    render(
      <DesignProvider>
        <MemoryRouter>
          <ReviewPerformance
            groups={sampleGroups}
            repositories={[
              { id: 2, name: "seakoi_app_rn" },
              { id: 3, name: "digitizing_web" },
              { id: 5, name: "OMS" },
            ]}
          />
        </MemoryRouter>
      </DesignProvider>,
    );

    expect(screen.getByText("近 7 天评审耗时与费用")).toBeInTheDocument();
    expect(screen.getByText("seakoi_app_rn")).toBeInTheDocument();
    expect(screen.getByText("OMS")).toBeInTheDocument();
    expect(screen.queryByText("digitizing_web")).not.toBeInTheDocument();
    expect(screen.queryByText("无有效样本")).not.toBeInTheDocument();
    expect(screen.getByText("$18.10")).toBeInTheDocument();
    expect(screen.getByText("$0.42")).toBeInTheDocument();
    expect(screen.getByText("$18.52")).toBeInTheDocument();
  });
});
