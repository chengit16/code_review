import { redirect } from 'next/navigation';

export default async function EffectivenessRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(resolved)) {
    if (typeof value === 'string') query.set(key, value);
    else if (Array.isArray(value) && value[0] !== undefined) {
      query.set(key, value[0]);
    }
  }
  const qs = query.toString();
  redirect(qs.length > 0 ? `/?${qs}` : '/');
}
