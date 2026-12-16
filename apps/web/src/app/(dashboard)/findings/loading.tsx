import { Skeleton } from '@/components/ui/skeleton';

export default function FindingsLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-44" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
