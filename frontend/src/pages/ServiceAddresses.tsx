/** @description 展示独立的 GitLab 回调与管理入口；部署地址来自受保护的服务接口。 */

import { useQuery } from "@tanstack/react-query";
import { Button, Card } from "antd";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { apiRequest } from "../api/client";
import { copyText } from "../ui/clipboard";
import { QueryState } from "../ui/QueryState";

/** 核对运行中的入口地址，避免把管理详情链接配置为只转发 Webhook 的隧道。 */
export function ServiceAddresses({ token, active = true }: {
  /** 内存中的管理凭据。 */ token: string;
  /** 不可见时不读取，避免其他视图刷新触发维护请求。 */ active?: boolean;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["service-addresses"], enabled: active, queryFn: ({ signal }) => apiRequest<{ webhook_url: string; management_url: string }>(token, "/api/service-addresses", { signal }) });
  async function copyAddress(key: string, value: string) {
    setCopyError(null);
    try {
      await copyText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => current === key ? null : current), 1800);
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : "无法自动复制，请手动选择地址复制");
    }
  }
  return <Card title="服务入口" className="service-address-card">
    <QueryState loading={query.isLoading} error={query.error} />
    {copyError && <p className="form-error" role="alert">{copyError}</p>}
    {query.data && <dl className="service-addresses">
      <div>
        <dt>GitLab 回调</dt>
        <dd className="service-address-row">
          <span className="mono">{query.data.webhook_url}</span>
          <Button size="small" type="text" aria-label="复制 GitLab 回调地址" icon={copiedKey === "webhook" ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copyAddress("webhook", query.data.webhook_url)}>{copiedKey === "webhook" ? "已复制" : "复制"}</Button>
        </dd>
      </div>
      <div>
        <dt>管理入口</dt>
        <dd className="service-address-row">
          <span className="mono">{query.data.management_url}</span>
          <Button size="small" type="text" aria-label="复制管理入口地址" icon={copiedKey === "management" ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copyAddress("management", query.data.management_url)}>{copiedKey === "management" ? "已复制" : "复制"}</Button>
        </dd>
      </div>
    </dl>}
  </Card>;
}
