import { redirect } from 'next/navigation';

export default function FeishuRedirectPage() {
  redirect('/settings?tab=feishu');
}
