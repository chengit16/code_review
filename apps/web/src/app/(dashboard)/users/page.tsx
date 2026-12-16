import { UsersPanel } from '@/features/users/components/users-panel';

export const dynamic = 'force-dynamic';

export default function UsersPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">用户与权限</h1>
      <UsersPanel />
    </main>
  );
}
