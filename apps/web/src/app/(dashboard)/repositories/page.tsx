import { RepositoriesTable } from '@/features/repositories/components/repositories-table';
import { RepositoryCreateForm } from '@/features/repositories/components/repository-create-form';

export const dynamic = 'force-dynamic';

export default function RepositoriesPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">仓库配置</h1>
      <RepositoryCreateForm />
      <RepositoriesTable />
    </main>
  );
}
