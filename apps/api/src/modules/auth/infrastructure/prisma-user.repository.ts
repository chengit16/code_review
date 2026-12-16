import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../platform/prisma';
import { type Role, User } from '../domain/user.entity';
import type { UserRepository } from '../domain/user.repository';

interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  role: string;
  refreshTokenHash: string | null;
  createdAt: Date;
}

function toUser(row: UserRow): User {
  return User.restore({
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    role: row.role as Role,
    refreshTokenHash: row.refreshTokenHash,
    createdAt: row.createdAt,
  });
}

/** 用户仓储的 Prisma 实现。 */
@Injectable()
export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(email: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { email } });
    return row === null ? null : toUser(row);
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row === null ? null : toUser(row);
  }

  async create(input: {
    email: string;
    passwordHash: string;
    role?: Role;
  }): Promise<User> {
    const row = await this.prisma.user.create({
      data: {
        email: input.email,
        passwordHash: input.passwordHash,
        ...(input.role === undefined ? {} : { role: input.role }),
      },
    });
    return toUser(row);
  }

  async setRefreshTokenHash(id: string, hash: string | null): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { refreshTokenHash: hash },
    });
  }
}
