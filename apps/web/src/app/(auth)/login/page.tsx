import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export default function LoginPage() {
  return (
    <Card className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-xl font-bold tracking-tight">登录</h1>
        <p className="text-sm text-muted">
          接入项目认证端点后在此提交登录表单。
        </p>
      </header>
      <form className="space-y-4">
        <div className="space-y-1.5">
          <label className="block text-sm font-medium" htmlFor="login-email">
            邮箱
          </label>
          <Input
            autoComplete="email"
            id="login-email"
            name="email"
            placeholder="you@example.com"
            required
            type="email"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-sm font-medium" htmlFor="login-password">
            密码
          </label>
          <Input
            autoComplete="current-password"
            id="login-password"
            name="password"
            required
            type="password"
          />
        </div>
        <Button className="w-full" type="submit">
          登录
        </Button>
      </form>
      <p className="text-center text-sm text-muted">
        <Link className="font-medium text-accent hover:underline" href="/notes">
          返回笔记示例
        </Link>
      </p>
    </Card>
  );
}
