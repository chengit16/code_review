'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { legacyFetchBlob } from '@/lib/legacy-api';

/** 带鉴权头的附件图片预览组件，使用 Blob URL 加载并在卸载时自动释放。 */
export function FeedbackAttachmentPreview({
  attachmentId,
  filename,
}: {
  attachmentId: number;
  filename?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    void legacyFetchBlob(`/api/feedback/attachments/${attachmentId}`)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachmentId]);

  if (failed) {
    return (
      <div className="flex h-20 w-28 items-center justify-center rounded-lg border border-border bg-secondary/30 text-[11px] text-muted">
        图片加载失败
      </div>
    );
  }
  if (!src) {
    return (
      <div className="h-20 w-28 animate-pulse rounded-lg border border-border bg-secondary/40" />
    );
  }
  return (
    <a
      className="block overflow-hidden rounded-lg border border-border hover:border-accent"
      href={src}
      rel="noreferrer"
      target="_blank"
      title={filename ?? `附件 #${attachmentId}`}
    >
      <Image
        alt={filename ?? `反馈截图 #${attachmentId}`}
        className="h-20 w-28 object-cover"
        height={80}
        src={src}
        unoptimized
        width={112}
      />
    </a>
  );
}
