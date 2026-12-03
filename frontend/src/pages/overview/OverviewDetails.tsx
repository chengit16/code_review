/** @description 明细模块在区块挂载时下载，资源失效时可刷新当前筛选。 */
import { Button } from "antd";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";

import type { ProblemDistributions } from "./ProblemDistributions";
import type { QualityOverview } from "./QualityOverview";

function DetailStatus({ failed }: { failed: boolean }) {
  return failed ? <div role="alert">明细加载失败。<Button onClick={() => window.location.reload()}>刷新页面</Button></div>
    : <p role="status">正在加载明细…</p>;
}

/** 展示当前筛选范围的发现反馈与处置，加载失败独立于首页汇总。 */
export function QualityDetails(props: ComponentProps<typeof QualityOverview>) {
  const module = useQuery({ queryKey: ["overview-module", "quality"], queryFn: () => import("./QualityOverview"),
    staleTime: Infinity, retry: false });
  return module.data ? <module.data.QualityOverview {...props} /> : <DetailStatus failed={module.isError} />;
}

/** 按需展示严重度和优化方向，同步沿用当前项目。 */
export function DiagnosisDetails(props: ComponentProps<typeof ProblemDistributions>) {
  const modules = useQuery({ queryKey: ["overview-module", "diagnosis"],
    queryFn: () => Promise.all([import("./ProblemDistributions"), import("./QualityBreakdown")]),
    staleTime: Infinity, retry: false });
  if (!modules.data) return <DetailStatus failed={modules.isError} />;
  const [{ ProblemDistributions }, { QualityBreakdown }] = modules.data;
  return <div className="overview-diagnosis-grid">
    <ProblemDistributions {...props} /><QualityBreakdown quality={props.data.quality} />
  </div>;
}
