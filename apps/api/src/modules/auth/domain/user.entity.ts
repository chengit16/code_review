/** 用户角色：与 Prisma Role 枚举一致。 */
export type Role = 'USER' | 'ADMIN';

export interface UserProps {
  id: string;
  email: string;
  passwordHash: string;
  role: Role;
  refreshTokenHash: string | null;
  createdAt: Date;
}

/** 对外可见的用户字段：永不含密码哈希。 */
export interface PublicUser {
  id: string;
  email: string;
  role: Role;
  createdAt: Date;
}

/** 用户实体：封装角色判断与脱敏投影，禁止贫血模型。 */
export class User {
  private constructor(private readonly props: UserProps) {}

  static restore(props: UserProps): User {
    return new User({ ...props });
  }

  get id(): string {
    return this.props.id;
  }

  get email(): string {
    return this.props.email;
  }

  get passwordHash(): string {
    return this.props.passwordHash;
  }

  get role(): Role {
    return this.props.role;
  }

  get refreshTokenHash(): string | null {
    return this.props.refreshTokenHash;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  hasRole(role: Role): boolean {
    return this.props.role === role;
  }

  withRefreshTokenHash(hash: string | null): User {
    return User.restore({ ...this.props, refreshTokenHash: hash });
  }

  toPublic(): PublicUser {
    return {
      id: this.props.id,
      email: this.props.email,
      role: this.props.role,
      createdAt: this.props.createdAt,
    };
  }
}

export function toPublicUser(user: User): PublicUser {
  return user.toPublic();
}
