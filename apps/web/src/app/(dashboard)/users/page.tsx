import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** 1:1 对齐 8781 路由：/users 统一收口至系统设置「访问权限与 OpenLDAP」标签。 */
export default function UsersRedirectPage() {
  redirect('/settings?tab=users');
}
