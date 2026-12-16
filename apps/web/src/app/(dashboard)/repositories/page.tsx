import { RepositoriesTable } from '@/features/repositories/components/repositories-table';

export const dynamic = 'force-dynamic';

export default function RepositoriesPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">仓库配置</h1>
      <RepositoriesTable />
    </main>
  );
}
