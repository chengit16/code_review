import { redirect } from 'next/navigation';

export default function ReviewRulesPlaceholderPage() {
  redirect('/settings?tab=rules');
}
