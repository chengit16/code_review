'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, type InputProps } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type SecretInputProps = Omit<InputProps, 'type'> & { secretLabel: string };

export function SecretInput({
  className,
  secretLabel,
  ...props
}: SecretInputProps) {
  const [isVisible, setIsVisible] = useState(false);
  const label = `${isVisible ? '隐藏' : '显示'}${secretLabel}`;

  return (
    <div className="relative">
      <Input
        {...props}
        autoComplete={props.autoComplete ?? 'new-password'}
        className={cn('pr-11', className)}
        type={isVisible && !props.disabled ? 'text' : 'password'}
      />
      <Button
        aria-label={label}
        className="absolute top-1/2 right-1 h-7 -translate-y-1/2 px-2"
        disabled={props.disabled}
        onClick={() => setIsVisible((visible) => !visible)}
        size="sm"
        title={label}
        type="button"
        variant="ghost"
      >
        {isVisible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </Button>
    </div>
  );
}
