/**
 * @description 鉴权截图附件缩略图与大图预览组件。
 *
 * 负责在内存口令模式与 Cookie 会话模式下安全读取附件并释放 ObjectURL；
 * 不负责附件上传或删除。
 */

import { Modal } from "antd";
import { useEffect, useState } from "react";

import { fetchAttachmentObjectUrl, type FeedbackAttachment } from "../../api/feedback";

function AuthenticatedThumb({
  token,
  attachment,
  onPreview,
}: {
  token: string;
  attachment: FeedbackAttachment;
  onPreview: (src: string, name: string) => void;
}) {
  const [src, setSrc] = useState<string>(token ? "" : attachment.url);

  // 内存口令模式需要携带认证头拉取 Blob，卸载或令牌变化时立即释放 ObjectURL。
  useEffect(() => {
    if (!token) {
      setSrc(attachment.url);
      return;
    }
    const controller = new AbortController();
    let createdUrl = "";
    void fetchAttachmentObjectUrl(token, attachment.url, controller.signal)
      .then((objectUrl) => {
        createdUrl = objectUrl;
        setSrc(objectUrl);
      })
      .catch(() => {
        setSrc("");
      });
    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [token, attachment.url]);

  return (
    <div
      className="feedback-thumb-card"
      role="button"
      tabIndex={0}
      onClick={() => { if (src) onPreview(src, attachment.original_name); }}
      onKeyDown={(event) => {
        if ((event.key === "Enter" || event.key === " ") && src) {
          event.preventDefault();
          onPreview(src, attachment.original_name);
        }
      }}
    >
      {src ? (
        <img src={src} alt={attachment.original_name} />
      ) : (
        <div style={{ height: 80, display: "grid", placeItems: "center", fontSize: 12, color: "#8c8c8c" }}>
          加载中…
        </div>
      )}
      <div className="feedback-thumb-caption" title={attachment.original_name}>
        {attachment.original_name}
      </div>
    </div>
  );
}

/** 截图附件网格参数。 */
export interface FeedbackAttachmentsProps {
  /** 会话或管理令牌。 */
  token: string;
  /** 已绑定议题的附件列表。 */
  attachments: FeedbackAttachment[];
}

/** 展示议题关联截图，点击可弹出大图查看。 */
export function FeedbackAttachments({ token, attachments }: FeedbackAttachmentsProps) {
  const [preview, setPreview] = useState<{ src: string; name: string } | null>(null);

  if (attachments.length === 0) return null;

  return (
    <div>
      <div className="feedback-section-head">
        <span>截图附件（{attachments.length}）</span>
        <span>点击查看大图</span>
      </div>
      <div className="feedback-thumb-grid">
        {attachments.map((att) => (
          <AuthenticatedThumb
            key={att.id}
            token={token}
            attachment={att}
            onPreview={(src, name) => setPreview({ src, name })}
          />
        ))}
      </div>
      <Modal
        open={preview !== null}
        title={preview?.name}
        footer={null}
        width={760}
        onCancel={() => setPreview(null)}
      >
        {preview && (
          <img
            src={preview.src}
            alt={preview.name}
            style={{ width: "100%", maxHeight: "70vh", objectFit: "contain", display: "block" }}
          />
        )}
      </Modal>
    </div>
  );
}
