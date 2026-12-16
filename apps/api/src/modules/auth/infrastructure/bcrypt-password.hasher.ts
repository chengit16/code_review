import { Injectable } from '@nestjs/common';
import { compare, hash } from 'bcryptjs';
import type { PasswordHasher } from '../domain/password-hasher';

/** bcrypt 实现：成本 10，纯 JS 实现，避免原生模块在镜像里编译。 */
@Injectable()
export class BcryptPasswordHasher implements PasswordHasher {
  private readonly rounds = 10;

  hash(plain: string): Promise<string> {
    return hash(plain, this.rounds);
  }

  verify(plain: string, stored: string): Promise<boolean> {
    return compare(plain, stored);
  }
}
