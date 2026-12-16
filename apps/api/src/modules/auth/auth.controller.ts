import { randomBytes } from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { env } from '../../config/env';
import {
  CSRF_COOKIE,
  REFRESH_COOKIE,
  readCookie,
} from '../../pipeline/cookies';
import { CurrentPrincipal, Public } from '../../pipeline/decorators';
import { CsrfGuard } from '../../pipeline/guards';
import { AuthService } from './application/auth.service';
import type { AccessPrincipal, IssuedTokens } from './domain/token-service';
import type { PublicUser } from './domain/user.entity';
import {
  AuthSessionResponseDto,
  PublicUserResponseDto,
} from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

const AUTH_COOKIE_PATH = '/api/v1/auth';
const AUTH_THROTTLE = { default: { limit: 5, ttl: 60_000 } };

/** 认证接入层：cookie 只在这里读写，业务判断全在 AuthService。 */
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('register')
  @ApiOperation({ operationId: 'register', summary: '注册账号' })
  @ApiCreatedResponse({ type: PublicUserResponseDto })
  register(@Body() body: RegisterDto): Promise<PublicUser> {
    return this.auth.register(body);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @HttpCode(200)
  @Post('login')
  @ApiOperation({ operationId: 'login', summary: '登录' })
  @ApiOkResponse({ type: AuthSessionResponseDto })
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ accessToken: string; user: PublicUser }> {
    const { tokens, user } = await this.auth.login(body);
    this.issueCookies(response, tokens);
    return { accessToken: tokens.accessToken, user };
  }

  @Public()
  @UseGuards(CsrfGuard)
  @HttpCode(200)
  @Post('refresh')
  @ApiOperation({ operationId: 'refreshSession', summary: '刷新会话' })
  @ApiOkResponse({ type: AuthSessionResponseDto })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ accessToken: string; user: PublicUser }> {
    const token = readCookie(request.headers.cookie, REFRESH_COOKIE) ?? '';
    const { tokens, user } = await this.auth.refresh(token);
    this.issueCookies(response, tokens);
    return { accessToken: tokens.accessToken, user };
  }

  @Public()
  @UseGuards(CsrfGuard)
  @HttpCode(204)
  @Post('logout')
  @ApiOperation({ operationId: 'logout', summary: '退出登录' })
  @ApiNoContentResponse()
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const token = readCookie(request.headers.cookie, REFRESH_COOKIE) ?? '';
    await this.auth.logout(token);
    response.clearCookie(REFRESH_COOKIE, { path: AUTH_COOKIE_PATH });
    response.clearCookie(CSRF_COOKIE, { path: '/' });
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'getCurrentUser', summary: '查询当前用户' })
  @ApiOkResponse({ type: PublicUserResponseDto })
  me(@CurrentPrincipal() principal: AccessPrincipal): Promise<PublicUser> {
    return this.auth.me(principal.sub);
  }

  private issueCookies(response: Response, tokens: IssuedTokens): void {
    const secure = env.NODE_ENV === 'production';
    response.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: AUTH_COOKIE_PATH,
      maxAge: tokens.refreshMaxAgeMs,
    });
    response.cookie(CSRF_COOKIE, randomBytes(16).toString('hex'), {
      httpOnly: false,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: tokens.refreshMaxAgeMs,
    });
  }
}
