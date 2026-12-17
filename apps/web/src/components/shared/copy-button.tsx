'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

export interface CopyButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
}

/** 一键复制按钮（用于回调地址、Webhook Secret、git checkout 命令等）。 */
export function CopyButton({
  value,
  label = '复制',
  copiedLabel = '已复制',
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Button
      onClick={() => void handleCopy()}
      size="sm"
      type="button"
      variant="outline"
    >
      {copied ? (
        <Check className="size-3.5 text-success" />
      ) : (
        <Copy className="size-3.5" />
      )}
      <span>{copied ? copiedLabel : label}</span>
    </Button>
  );
}
