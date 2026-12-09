/** @description 独立操作日志页面；仅管理员可访问，复用 AuditLogPanel。 */
import { AuditLogPanel } from "./AuditLogPanel";
import { PageHeader } from "../ui/PageHeader";

/** 展示登录、登出、门禁、反馈、报告下载及系统配置等全量操作流水。 */
export function AuditLogsPage({ token }: { /** 内存管理会话。 */ token: string }) {
  return (
    <div className="page">
      <PageHeader title="操作日志" />
      <AuditLogPanel token={token} />
    </div>
  );
}
