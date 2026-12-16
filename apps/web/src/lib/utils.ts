import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** 合并并去重 Tailwind className。 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
