/**
 * @description 优化反馈提交弹窗：支持优先级/类型/模块选择与多图上传、粘贴截图。
 *
 * 负责草稿表单、截图上传与提交回调；不负责列表刷新逻辑。
 */

import { App, Button, Input, Modal, Select } from "antd";
import { Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  createFeedbackIssue,
  uploadFeedbackAttachment,
  type FeedbackAttachment,
  type FeedbackDetail,
  type FeedbackKind,
  type FeedbackModule,
  type FeedbackPriority,
  type FeedbackTargetRepo,
} from "../../api/feedback";
import { confirmDiscard } from "../../ui/UnsavedChangesGuard";
import { KIND_OPTIONS, MODULE_OPTIONS, PRIORITY_OPTIONS } from "./constants";

interface UploadedDraft {
  attachment: FeedbackAttachment;
  previewUrl: string;
}

/** 提交反馈弹窗参数。 */
export interface FeedbackSubmitModalProps {
  /** 会话或管理令牌。 */
  token: string;
  /** 是否打开弹窗。 */
  open: boolean;
  /** 可关联的已接入业务项目列表。 */
  targets: FeedbackTargetRepo[];
  /** 关闭弹窗回调。 */
  onClose: () => void;
  /** 创建成功回调，交由父页刷新列表并定位到新议题。 */
  onCreated: (created: FeedbackDetail) => void;
}

/** 允许所有登录用户通过文字和最多 5 张截图提交本平台或业务项目的优化反馈。 */
export function FeedbackSubmitModal({
  token,
  open,
  targets,
  onClose,
  onCreated,
}: FeedbackSubmitModalProps) {
  const { message } = App.useApp();
  const [targetValue, setTargetValue] = useState<string>("platform");
  const [priority, setPriority] = useState<FeedbackPriority>("P2");
  const [kind, setKind] = useState<FeedbackKind>("optimization");
  const [module, setModule] = useState<FeedbackModule>("评审任务");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [uploads, setUploads] = useState<UploadedDraft[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadRequest = useRef<AbortController | null>(null);
  const previewUrls = useRef(new Set<string>());

  useEffect(() => {
    const urls = previewUrls.current;
    return () => {
      uploadRequest.current?.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  async function handleFiles(files: File[]) {
    if (uploadRequest.current || submitting || files.length === 0) return;
    const remaining = 5 - uploads.length;
    if (remaining <= 0) {
      message.warning("最多上传 5 张截图");
      return;
    }
    const batch = files.slice(0, remaining);
    const request = new AbortController();
    uploadRequest.current = request;
    setUploading(true);
    try {
      for (const file of batch) {
        const attachment = await uploadFeedbackAttachment(token, file, request.signal);
        if (request.signal.aborted) return;
        const previewUrl = URL.createObjectURL(file);
        previewUrls.current.add(previewUrl);
        setUploads((prev) => [...prev, { attachment, previewUrl }]);
      }
    } catch (error) {
      if (!request.signal.aborted) message.error(error instanceof Error ? error.message : "上传截图失败");
    } finally {
      uploadRequest.current = null;
      if (!request.signal.aborted) setUploading(false);
    }
  }

  // 支持在弹窗内直接 Ctrl/Cmd + V 粘贴剪贴板截图。
  useEffect(() => {
    if (!open) return;
    function onPaste(event: ClipboardEvent) {
      const items = Array.from(event.clipboardData?.items ?? []);
      const files = items
        .filter((item) => item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      if (files.length > 0) {
        void handleFiles(files);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  function removeUpload(index: number) {
    const target = uploads[index];
    if (!target) return;
    URL.revokeObjectURL(target.previewUrl);
    previewUrls.current.delete(target.previewUrl);
    setUploads((prev) => prev.filter((item) => item !== target));
  }

  function closeDraft() {
    if (submitting) return;
    if (!confirmDiscard(Boolean(title.trim() || description.trim() || uploads.length))) return;
    uploadRequest.current?.abort();
    onClose();
  }

  async function handleSubmit() {
    if (uploadRequest.current || submitting) return;
    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    if (!cleanTitle || !cleanDesc) {
      message.warning("请填写标题和详细描述");
      return;
    }
    setSubmitting(true);
    try {
      const isRepo = targetValue.startsWith("repo:");
      const created = await createFeedbackIssue(token, {
        target_scope: isRepo ? "repository" : "platform",
        repository_id: isRepo ? Number(targetValue.slice(5)) : null,
        priority,
        kind,
        module,
        title: cleanTitle,
        description: cleanDesc,
        attachment_ids: uploads.map((item) => item.attachment.id),
      });
      message.success(`已提交反馈 #${created.id}`);
      onCreated(created);
      onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "提交失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      title="提交优化反馈"
      width={560}
      onCancel={closeDraft}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={closeDraft} disabled={submitting}>取消</Button>,
        <Button
          key="submit"
          type="primary"
          loading={submitting}
          disabled={uploading}
          onClick={() => void handleSubmit()}
        >
          提交反馈
        </Button>,
      ]}
    >
      <div className="feedback-drawer-stack">
        {targets.length > 0 && (
          <div className="feedback-field">
            <label htmlFor="fb-target">目标项目</label>
            <Select
              id="fb-target"
              value={targetValue}
              onChange={setTargetValue}
              options={[
                { value: "platform", label: "Code Review 平台本身（本机仓库）" },
                ...targets.map((repo) => ({
                  value: `repo:${repo.id}`,
                  label: `业务项目 · ${repo.name}`,
                })),
              ]}
            />
          </div>
        )}

        <div className="feedback-form-grid-3">
          <div className="feedback-field">
            <label htmlFor="fb-priority">优先级</label>
            <Select
              id="fb-priority"
              value={priority}
              onChange={setPriority}
              options={PRIORITY_OPTIONS.map(({ value, label }) => ({ value, label }))}
            />
          </div>
          <div className="feedback-field">
            <label htmlFor="fb-kind">类型</label>
            <Select
              id="fb-kind"
              value={kind}
              onChange={setKind}
              options={KIND_OPTIONS.map(({ value, label }) => ({ value, label }))}
            />
          </div>
          <div className="feedback-field">
            <label htmlFor="fb-module">所属模块</label>
            <Select
              id="fb-module"
              value={module}
              onChange={setModule}
              options={MODULE_OPTIONS}
            />
          </div>
        </div>

        <div className="feedback-field">
          <label htmlFor="fb-title">标题</label>
          <Input
            id="fb-title"
            value={title}
            maxLength={200}
            placeholder="简明概括遇到的问题或希望优化的点"
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>

        <div className="feedback-field">
          <label htmlFor="fb-desc">详细描述</label>
          <Input.TextArea
            id="fb-desc"
            value={description}
            rows={4}
            maxLength={10000}
            placeholder="补充复现步骤、当前现象与期望效果"
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>

        <div className="feedback-field">
          <label>截图附件（最多 5 张，支持选择或直接粘贴）</label>
          <div
            className="feedback-upload-zone"
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                fileInputRef.current?.click();
              }
            }}
          >
            <Upload size={18} aria-hidden="true" />
            <div>{uploading ? "正在上传截图…" : "点击选择图片，或直接 Ctrl/Cmd + V 粘贴截图"}</div>
            <div style={{ fontSize: 12, color: "#8c8c8c" }}>PNG / JPG / WebP / GIF，单张 ≤ 5MB</div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              style={{ display: "none" }}
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                if (picked.length > 0) void handleFiles(picked);
                event.target.value = "";
              }}
            />
          </div>

          {uploads.length > 0 && (
            <div className="feedback-upload-list">
              {uploads.map((item, idx) => (
                <div className="feedback-upload-chip" key={item.attachment.id}>
                  <img src={item.previewUrl} alt={item.attachment.original_name} />
                  <button
                    type="button"
                    className="feedback-upload-remove"
                    aria-label={`移除 ${item.attachment.original_name}`}
                    onClick={() => removeUpload(idx)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
