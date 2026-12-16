import { resolve } from 'node:path';
import type { OpenAPIObject } from '@nestjs/swagger';
import { exportOpenApi } from './openapi.helper';

type JsonContent = {
  content?: Record<string, { schema?: { $ref?: string } }>;
};

function assertContract(document: OpenAPIObject): void {
  const post = document.paths?.['/api/v1/notes']?.post;
  const reqRef = (post?.requestBody as JsonContent | undefined)?.content?.[
    'application/json'
  ]?.schema?.$ref;
  if (reqRef !== '#/components/schemas/CreateNoteDto') {
    throw new Error(
      'OpenAPI 契约缺 CreateNoteDto requestBody，实际: ' + reqRef,
    );
  }

  const get = document.paths?.['/api/v1/notes']?.get;
  const listResRef = (get?.responses?.['200'] as JsonContent | undefined)
    ?.content?.['application/json']?.schema?.$ref;
  if (listResRef !== '#/components/schemas/NotePageResponseDto') {
    throw new Error(
      'OpenAPI 契约缺 GET /notes 200 NotePageResponseDto，实际: ' + listResRef,
    );
  }

  const schemas = document.components?.schemas ?? {};
  for (const name of [
    'CreateNoteDto',
    'NoteResponseDto',
    'NotePageResponseDto',
    'PublicUserResponseDto',
    'AuthSessionResponseDto',
    'CreateAgentSchemeDto',
    'AgentSchemeResponseDto',
    'AgentSchemePageResponseDto',
    'CreateAgentReviewDto',
    'AgentReviewRunResponseDto',
    'AgentReviewDetailResponseDto',
    'AgentReviewMetricsResponseDto',
    'AgentReviewPageResponseDto',
    'AuditEventPageResponseDto',
  ]) {
    if (schemas[name] === undefined) {
      throw new Error('OpenAPI 契约缺 components.schemas.' + name);
    }
  }
  const problem = schemas.ProblemDetails as
    | { properties?: Record<string, unknown> }
    | undefined;
  if (problem?.properties?.errors === undefined) {
    throw new Error('OpenAPI 契约缺 ProblemDetails.errors');
  }
  if (document.paths?.['/healthz'] !== undefined) {
    throw new Error('健康检查端点不应进入 OpenAPI');
  }
  if (document.paths?.['/readyz'] !== undefined) {
    throw new Error('健康检查端点不应进入 OpenAPI');
  }
}

async function main(): Promise<void> {
  const output = resolve(
    process.env.OPENAPI_OUTPUT ?? 'node_modules/.tmp/openapi.json',
  );
  const document = await exportOpenApi(output);
  assertContract(document);
  console.log('OpenAPI contract OK: ' + output);
}

void main().catch((error: unknown) => {
  console.error('[export:openapi] 契约校验失败:', error);
  process.exit(1);
});
