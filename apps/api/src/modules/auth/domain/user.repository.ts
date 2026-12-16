import type { Role, User } from './user.entity';

/** 仓储注入令牌。 */
export const USER_REPOSITORY = Symbol('USER_REPOSITORY');

/** 用户仓储端口：auth 用例只依赖这里声明的能力。 */
export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  create(input: {
    email: string;
    passwordHash: string;
    role?: Role;
  }): Promise<User>;
  setRefreshTokenHash(id: string, hash: string | null): Promise<void>;
}
