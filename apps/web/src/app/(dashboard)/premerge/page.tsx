import { redirect } from 'next/navigation';

export default function PremergePage() {
  redirect('/jobs?source=premerge');
}
