import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { RequestMethod, type Type } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { cleanupOpenApiDoc } from 'nestjs-zod';

function collectControllers(moduleClass: Type, seen = new Set<Type>()): Type[] {
  if (seen.has(moduleClass)) return [];
  seen.add(moduleClass);
  const controllers = (Reflect.getMetadata(
    MODULE_METADATA.CONTROLLERS,
    moduleClass,
  ) ?? []) as Type[];
  const imports = (Reflect.getMetadata(MODULE_METADATA.IMPORTS, moduleClass) ??
    []) as Array<Type | { module: Type }>;
  return [
    ...controllers,
    ...imports.flatMap((item) =>
      collectControllers(typeof item === 'function' ? item : item.module, seen),
    ),
  ];
}

/**
 * 无服务导出 OpenAPI：只装载 controller 元数据，依赖用替身，
 * 不连数据库、不监听端口，供 CI 做契约比较。
 * @param output - 输出文件路径。
 * @returns 清理并补全错误契约后的 OpenAPI 文档。
 */
export async function exportOpenApi(output: string): Promise<OpenAPIObject> {
  // 允许在无数据库环境导出：env 校验只要求非空连接串
  process.env.DATABASE_URL ??= 'postgresql://localhost:5432/placeholder';

  const [{ AppModule }, { applyProblemDetailsContract }] = await Promise.all([
    import('../app.module'),
    import('../openapi'),
  ]);

  const module = await Test.createTestingModule({
    controllers: collectControllers(AppModule),
  })
    .useMocker(() => ({}))
    .compile();
  const app = module.createNestApplication({ logger: false });

  try {
    app.setGlobalPrefix('api/v1', {
      exclude: [
        { path: 'healthz', method: RequestMethod.GET },
        { path: 'readyz', method: RequestMethod.GET },
      ],
    });
    const document = applyProblemDetailsContract(
      cleanupOpenApiDoc(
        SwaggerModule.createDocument(
          app,
          new DocumentBuilder()
            .setTitle('OpenCodeReview API')
            .setVersion('1')
            .setOpenAPIVersion('3.1.0')
            .addBearerAuth()
            .build(),
        ),
        { version: '3.1' },
      ),
    );
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, JSON.stringify(document, null, 2) + '\n');
    console.log('OpenAPI exported without services: ' + output);
    return document;
  } finally {
    await app.close();
  }
}
if (process.argv[1]?.endsWith('openapi.helper.ts')) {
  void exportOpenApi(
    resolve(process.env.OPENAPI_OUTPUT ?? 'node_modules/.tmp/openapi.json'),
  );
}
