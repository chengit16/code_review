/** @description 企业 OpenLDAP (ldaps://) 登录配置与连接测试卡片；Bind 密码仅密文保存不回显。 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, Form, Input, InputNumber, Select, Space, Switch, Tag } from "antd";
import { useEffect, useState } from "react";

import { apiRequest } from "../api/client";
import { ReadFeedback } from "../ui/ReadFeedback";

interface LdapSettingsResponse {
  enabled: boolean;
  server_url: string;
  base_dn: string;
  bind_dn: string;
  has_bind_password: boolean;
  user_attr: string;
  tls_verify: boolean;
  ca_cert_path: string;
  default_role: "reviewer" | "reader";
  timeout_seconds: number;
  updated_at: string;
}

interface LdapDraft {
  enabled: boolean;
  server_url: string;
  base_dn: string;
  bind_dn: string;
  bind_password: string;
  user_attr: string;
  tls_verify: boolean;
  ca_cert_path: string;
  default_role: "reviewer" | "reader";
  timeout_seconds: number;
}

const DEFAULT_DRAFT: LdapDraft = {
  enabled: false,
  server_url: "",
  base_dn: "",
  bind_dn: "",
  bind_password: "",
  user_attr: "uid",
  tls_verify: true,
  ca_cert_path: "",
  default_role: "reviewer",
  timeout_seconds: 5,
};

/** 管理员在「访问权限」中配置企业 OpenLDAP；需启用多人账号登录模式后生效。 */
export function LdapSettingsCard({ token }: { /** 内存管理会话。 */ token: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["management-ldap-settings"],
    queryFn: () => apiRequest<LdapSettingsResponse>(token, "/api/auth/ldap"),
  });
  const [draft, setDraft] = useState<LdapDraft>(DEFAULT_DRAFT);
  const [saveNotice, setSaveNotice] = useState("");
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const data = query.data && !Array.isArray(query.data) && typeof query.data === "object"
    ? query.data : undefined;

  useEffect(() => {
    if (!data) return;
    setDraft({
      enabled: Boolean(data.enabled),
      server_url: data.server_url ?? "",
      base_dn: data.base_dn ?? "",
      bind_dn: data.bind_dn ?? "",
      bind_password: "",
      user_attr: data.user_attr || "uid",
      tls_verify: data.tls_verify ?? true,
      ca_cert_path: data.ca_cert_path ?? "",
      default_role: data.default_role === "reader" ? "reader" : "reviewer",
      timeout_seconds: data.timeout_seconds || 5,
    });
  }, [data]);

  const save = useMutation({
    mutationFn: () => apiRequest<LdapSettingsResponse>(token, "/api/auth/ldap", {
      method: "PUT",
      body: JSON.stringify({
        enabled: draft.enabled,
        server_url: draft.server_url,
        base_dn: draft.base_dn,
        bind_dn: draft.bind_dn,
        ...(draft.bind_password ? { bind_password: draft.bind_password } : {}),
        user_attr: draft.user_attr,
        tls_verify: draft.tls_verify,
        ca_cert_path: draft.ca_cert_path,
        default_role: draft.default_role,
        timeout_seconds: draft.timeout_seconds,
      }),
    }),
    onSuccess: () => {
      setSaveNotice("OpenLDAP 配置已保存");
      setDraft((current) => ({ ...current, bind_password: "" }));
      void client.invalidateQueries({ queryKey: ["management-ldap-settings"] });
      void client.invalidateQueries({ queryKey: ["access-health"] });
    },
  });

  const test = useMutation({
    mutationFn: () => apiRequest<{ ok: boolean; message: string }>(token, "/api/auth/ldap/test", {
      method: "POST",
      body: JSON.stringify({
        server_url: draft.server_url,
        base_dn: draft.base_dn,
        bind_dn: draft.bind_dn,
        ...(draft.bind_password ? { bind_password: draft.bind_password } : {}),
        user_attr: draft.user_attr,
        tls_verify: draft.tls_verify,
        ca_cert_path: draft.ca_cert_path,
        timeout_seconds: draft.timeout_seconds,
      }),
    }),
    onSuccess: (result) => setTestResult(result),
  });

  function updateField<K extends keyof LdapDraft>(key: K, value: LdapDraft[K]) {
    setSaveNotice("");
    setTestResult(null);
    save.reset();
    test.reset();
    setDraft((current) => ({ ...current, [key]: value }));
  }

  const [expanded, setExpanded] = useState(false);
  const showForm = expanded || draft.enabled || Boolean(data?.enabled || save.error || test.error || testResult);
  return <Card
    className="auth-mode-card"
    size="small"
    title={<Space size="small"><span>企业 OpenLDAP 登录</span>{data && <Tag color={data.enabled ? "blue" : "default"}>{data.enabled ? "已启用" : "未启用"}</Tag>}</Space>}
    extra={<Button type="link" aria-expanded={showForm} disabled={draft.enabled || Boolean(data?.enabled)} onClick={() => setExpanded((value) => !value)}>{showForm ? "收起配置" : "展开配置"}</Button>}
  >
    <ReadFeedback name="OpenLDAP 配置" loading={query.isPending} error={query.error} onRetry={() => void query.refetch()} />
    {data && showForm && <Form layout="vertical" onFinish={() => save.mutate()}>
      <Form.Item label="启用 OpenLDAP 登录"><Switch checked={draft.enabled} disabled={save.isPending} aria-label="启用 OpenLDAP 登录" onChange={(checked) => updateField("enabled", checked)} /></Form.Item>
      <div className="settings-grid-two" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "0 16px" }}>
        <Form.Item label="LDAP 地址（ldaps://）" required={draft.enabled}>
          <Input placeholder="ldaps://ldap.example.com:636" value={draft.server_url} onChange={(e) => updateField("server_url", e.target.value)} />
        </Form.Item>
        <Form.Item label="用户搜索根节点（Base DN）" required={draft.enabled}>
          <Input placeholder="ou=users,dc=example,dc=com" value={draft.base_dn} onChange={(e) => updateField("base_dn", e.target.value)} />
        </Form.Item>
        <Form.Item label="服务查询账号（Bind DN）" required={draft.enabled}>
          <Input placeholder="cn=readonly,dc=example,dc=com" value={draft.bind_dn} onChange={(e) => updateField("bind_dn", e.target.value)} />
        </Form.Item>
        <Form.Item label={data.has_bind_password ? "服务账号密码（留空保留已保存密码）" : "服务账号密码"} required={draft.enabled && !data.has_bind_password}>
          <Input.Password autoComplete="new-password" placeholder={data.has_bind_password ? "已保存密文，留空则不修改" : "请输入服务账号密码"} value={draft.bind_password} onChange={(e) => updateField("bind_password", e.target.value)} />
        </Form.Item>
        <Form.Item label="登录匹配属性">
          <Input placeholder="uid" value={draft.user_attr} onChange={(e) => updateField("user_attr", e.target.value)} />
        </Form.Item>
        <Form.Item label="首次登录默认角色">
          <Select value={draft.default_role} onChange={(value) => updateField("default_role", value)} options={[
            { value: "reviewer", label: "普通研发（看报告 + 反馈，禁强制放行）" },
            { value: "reader", label: "只读（仅查看报告）" },
          ]} />
        </Form.Item>
        <Form.Item label="CA 证书路径（可选）">
          <Input placeholder="/path/to/company-ca.pem" value={draft.ca_cert_path} disabled={!draft.tls_verify} onChange={(e) => updateField("ca_cert_path", e.target.value)} />
        </Form.Item>
        <Form.Item label="连接超时（秒）">
          <Space size="middle" align="center">
            <InputNumber min={1} max={30} value={draft.timeout_seconds} onChange={(value) => updateField("timeout_seconds", Number(value) || 5)} />
            <Switch checked={draft.tls_verify} checkedChildren="校验 TLS 证书" unCheckedChildren="跳过证书校验" aria-label="校验 TLS 证书" onChange={(checked) => updateField("tls_verify", checked)} />
          </Space>
        </Form.Item>
      </div>
      {(save.error || test.error) && <Alert type="error" showIcon style={{ marginBottom: 12 }} message={(save.error || test.error)?.message} />}
      {saveNotice && <Alert type="success" showIcon style={{ marginBottom: 12 }} message={saveNotice} />}
      {testResult && <Alert type={testResult.ok ? "success" : "error"} showIcon style={{ marginBottom: 12 }} message={testResult.message} />}
      <Space>
        <Button type="primary" htmlType="submit" loading={save.isPending} disabled={test.isPending}>保存 LDAP 配置</Button>
        <Button loading={test.isPending} disabled={save.isPending} onClick={() => test.mutate()}>测试 LDAP 连接</Button>
      </Space>
    </Form>}
  </Card>;
}
