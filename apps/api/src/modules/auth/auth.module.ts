import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthService } from './application/auth.service';
import { AuthController } from './auth.controller';
import { PASSWORD_HASHER } from './domain/password-hasher';
import { TOKEN_SERVICE } from './domain/token-service';
import { USER_REPOSITORY } from './domain/user.repository';
import { BcryptPasswordHasher } from './infrastructure/bcrypt-password.hasher';
import { JwtTokenService } from './infrastructure/jwt-token.service';
import { PrismaUserRepository } from './infrastructure/prisma-user.repository';

/** 认证模块：只在这里把端口绑到实现。 */
@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    { provide: USER_REPOSITORY, useClass: PrismaUserRepository },
    { provide: PASSWORD_HASHER, useClass: BcryptPasswordHasher },
    { provide: TOKEN_SERVICE, useClass: JwtTokenService },
  ],
  // 全局守卫在 AppModule 里实例化，需要拿到令牌服务
  exports: [AuthService, TOKEN_SERVICE],
})
export class AuthModule {}
