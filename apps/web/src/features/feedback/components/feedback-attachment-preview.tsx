'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { legacyFetchBlob } from '@/lib/legacy-api';

/** 带鉴权头的附件图片预览组件：缩略图展示 + 760px 页内大图灯箱预览，卸载时自动释放 Blob URL。 */
export function FeedbackAttachmentPreview({
  attachmentId,
  filename,
}: {
  attachmentId: number;
  filename?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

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

  const caption = filename ?? `附件 #${attachmentId}`;

  if (failed) {
    return (
      <div className="flex h-24 w-32 items-center justify-center rounded-lg border border-border bg-secondary/30 text-[11px] text-muted">
        图片加载失败
      </div>
    );
  }
  if (!src) {
    return (
      <div className="h-24 w-32 animate-pulse rounded-lg border border-border bg-secondary/40" />
    );
  }
  return (
    <>
      <button
        className="group w-32 overflow-hidden rounded-lg border border-border bg-surface text-left transition-colors hover:border-accent"
        onClick={() => setLightboxOpen(true)}
        title={`点击查看大图：${caption}`}
        type="button"
      >
        <Image
          alt={caption}
          className="h-20 w-full object-cover"
          height={80}
          src={src}
          unoptimized
          width={128}
        />
        <div className="truncate border-t border-border px-1.5 py-1 text-[10px] text-muted group-hover:text-foreground">
          {caption}
        </div>
      </button>

      <Dialog onOpenChange={setLightboxOpen} open={lightboxOpen}>
        <DialogContent className="max-w-[760px]">
          <DialogHeader>
            <DialogTitle className="truncate text-sm">{caption}</DialogTitle>
          </DialogHeader>
          <div className="flex justify-center overflow-hidden rounded-lg bg-secondary/20 p-2">
            <Image
              alt={caption}
              className="max-h-[70vh] w-auto max-w-full object-contain"
              height={600}
              src={src}
              unoptimized
              width={720}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
