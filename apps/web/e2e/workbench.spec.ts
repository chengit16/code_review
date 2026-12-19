import { expect, type Page, test } from '@playwright/test';

function corsHeadersFor(requestHeaders: Record<string, string>) {
  const origin = requestHeaders.origin ?? 'http://127.0.0.1:3110';
  const requestedHeaders =
    requestHeaders['access-control-request-headers'] ??
    'content-type, x-request-id, authorization';
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers': requestedHeaders,
    'content-type': 'application/json',
  };
}

function jsonResponse(
  body: unknown,
  requestHeaders: Record<string, string> = {},
  status = 200,
) {
  return {
    status,
    headers: corsHeadersFor(requestHeaders),
    body: JSON.stringify(body),
  };
}

/** 拦截 v2 与存量双栈 API，返回契约一致的最小仿真夹具以验证真实浏览器端到端渲染与交互。 */
async function installWorkbenchMocks(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const reqHeaders = route.request().headers();
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeadersFor(reqHeaders) });
      return;
    }
    const pathname = new URL(route.request().url()).pathname;
    const reply = (body: unknown) => jsonResponse(body, reqHeaders);

    if (pathname === '/api/v1/agent-reviews/metrics') {
      await route.fulfill(
        reply({
          totalRuns: 12,
          shadowRuns: 10,
          primaryRuns: 2,
          queuedRuns: 0,
          runningRuns: 0,
          succeededRuns: 12,
          failedRuns: 0,
          successRate: 1,
          avgDurationMs: 420,
          totalFindings: 18,
          avgFindingsPerRun: 1.5,
          totalPromptTokens: 12400,
          totalCompletionTokens: 3200,
        }),
      );
      return;
    }

    if (pathname === '/api/v1/agent-reviews/run-e2e-1') {
      await route.fulfill(
        reply({
          id: 'run-e2e-1',
          schemeId: '11111111-1111-4111-8111-111111111111',
          repositoryPath: 'seakoi/open-code-review',
          mrIid: 88,
          commitSha: '9f8e7d6c5b4a',
          sourceBranch: 'feat/mastra',
          targetBranch: 'main',
          diffContent: '+++ b/src/query.ts\n+prisma.$queryRawUnsafe(sql);',
          mode: 'SHADOW',
          status: 'SUCCEEDED',
          legacyJobId: '99',
          summary: '发现 1 条 SQL 注入高危问题',
          errorMessage: null,
          modelUsed: 'gpt-5.4',
          promptTokens: 320,
          completionTokens: 140,
          durationMs: 420,
          publicationStatus: 'SKIPPED',
          publicationMessage: 'SHADOW 模式不触发外部回写',
          publishedAt: null,
          workerId: 'worker-e2e',
          leaseExpiresAt: null,
          startedAt: '2026-12-17T00:00:00.000Z',
          finishedAt: '2026-12-17T00:00:01.000Z',
          createdAt: '2026-12-17T00:00:00.000Z',
          updatedAt: '2026-12-17T00:00:01.000Z',
          findingCount: 1,
          findings: [
            {
              id: 'finding-e2e-1',
              runId: 'run-e2e-1',
              filePath: 'src/query.ts',
              lineStart: 12,
              lineEnd: 12,
              severity: 'HIGH',
              category: 'security',
              title: '禁止使用 $queryRawUnsafe',
              description: '存在 SQL 注入风险',
              suggestion: '改用参数化查询模板',
              confidence: 0.96,
              createdAt: '2026-12-17T00:00:01.000Z',
            },
          ],
        }),
      );
      return;
    }

    if (pathname === '/api/v1/agent-reviews') {
      await route.fulfill(
        reply({
          items: [
            {
              id: 'run-e2e-1',
              schemeId: '11111111-1111-4111-8111-111111111111',
              repositoryPath: 'seakoi/open-code-review',
              mrIid: 88,
              commitSha: '9f8e7d6c5b4a',
              sourceBranch: 'feat/mastra',
              targetBranch: 'main',
              diffContent: '+sql',
              mode: 'SHADOW',
              status: 'SUCCEEDED',
              legacyJobId: '99',
              summary: '发现 1 条 SQL 注入高危问题',
              errorMessage: null,
              modelUsed: 'gpt-5.4',
              promptTokens: 320,
              completionTokens: 140,
              durationMs: 420,
              publicationStatus: 'SKIPPED',
              publicationMessage: null,
              publishedAt: null,
              workerId: 'worker-e2e',
              leaseExpiresAt: null,
              startedAt: null,
              finishedAt: null,
              createdAt: '2026-12-17T00:00:00.000Z',
              updatedAt: '2026-12-17T00:00:01.000Z',
              findingCount: 1,
            },
          ],
          page: 1,
          pageSize: 20,
          total: 1,
        }),
      );
      return;
    }

    if (pathname === '/api/v1/agent-schemes') {
      await route.fulfill(
        reply({
          items: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              name: '默认安全审查方案',
              description: '聚焦安全漏洞与并发一致性',
              modelName: 'gpt-5.4',
              baseUrl: null,
              apiKeyEnvVar: 'MASTRA_DEFAULT_API_KEY',
              hasApiKey: true,
              apiKeyMask: 'sk-d••••1234',
              reasoningEffort: 'MEDIUM',
              systemPrompt: '严格审查提交 diff 中的安全与并发缺陷。',
              maxSteps: 6,
              isDefault: true,
              isActive: true,
              createdAt: '2026-12-17T00:00:00.000Z',
              updatedAt: '2026-12-17T00:00:00.000Z',
            },
          ],
          page: 1,
          pageSize: 20,
          total: 1,
        }),
      );
      return;
    }

    if (pathname === '/api/v1/audit-events') {
      await route.fulfill(
        reply({
          items: [
            {
              id: 'audit-1',
              requestId: 'req-e2e-1',
              actorId: 'admin',
              method: 'POST',
              path: '/api/v1/agent-reviews',
              statusCode: 201,
              durationMs: 18,
              createdAt: '2026-12-17T00:00:00.000Z',
            },
          ],
          page: 1,
          pageSize: 20,
          total: 1,
        }),
      );
      return;
    }

    await route.fulfill(reply({ items: [], total: 0 }));
  });

  await page.route('**/legacy-api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace(
      /^\/legacy-api/,
      '',
    );

    if (pathname === '/api/health') {
      await route.fulfill(
        jsonResponse({
          status: 'ok',
          auth_mode: 'users',
          ldap_enabled: false,
          worker: 'running',
        }),
      );
      return;
    }

    if (pathname === '/api/auth/me') {
      await route.fulfill(
        jsonResponse({
          id: 1,
          username: 'admin',
          role: 'admin',
        }),
      );
      return;
    }

    if (pathname === '/api/review-effectiveness') {
      await route.fulfill(
        jsonResponse({
          days: 7,
          quality: {
            summary: {
              total: 10,
              helpful: 6,
              false_positive: 1,
              ignored: 1,
              unmarked: 2,
            },
            trend: [
              {
                day: '2026-12-16',
                total: 10,
                helpful: 6,
                false_positive: 1,
                ignored: 1,
                unmarked: 2,
              },
            ],
            categories: [],
            projects: [
              {
                id: 1,
                name: 'seakoi/open-code-review',
                total: 10,
                helpful: 6,
                false_positive: 1,
                ignored: 1,
                unmarked: 2,
              },
            ],
          },
          dashboard: {
            current: {
              completion: { numerator: 9, denominator: 10 },
              publication: { numerator: 8, denominator: 10 },
              helpful: { numerator: 6, denominator: 7 },
              feedback: { numerator: 8, denominator: 10 },
              coverage: { numerator: 18, denominator: 20 },
            },
            previous: {
              completion: { numerator: 8, denominator: 10 },
              publication: { numerator: 8, denominator: 10 },
              helpful: { numerator: 5, denominator: 7 },
              feedback: { numerator: 7, denominator: 10 },
              coverage: { numerator: 18, denominator: 20 },
            },
            timings: [{ key: 'elapsed', samples: 9, p50: 45, p90: 120 }],
          },
        }),
      );
      return;
    }

    if (pathname === '/api/overview') {
      await route.fulfill(
        jsonResponse({
          summary: {
            repositories: 4,
            queued: 1,
            running: 2,
            complete: 42,
            attention: 0,
            historical_failed: 1,
            notification_failed: 0,
            total: 46,
          },
          todo: {
            events_attention: 0,
            premerge_failed: 0,
            premerge_partial: 0,
          },
          issue_todo: {
            open_count: 3,
          },
          recent: [
            {
              id: 99,
              repository_name: 'seakoi/open-code-review',
              status: 'succeeded',
              effective_status: 'succeeded',
              commit_sha: '9f8e7d6c5b4a',
              gate_decision: 'pass',
            },
          ],
        }),
      );
      return;
    }

    if (pathname === '/api/jobs/99') {
      await route.fulfill(
        jsonResponse({
          id: 99,
          effective_status: 'succeeded',
          gate_decision: 'pass',
          effective_document: {
            findings: [
              {
                finding_id: 'legacy-f-1',
                path: 'src/query.ts',
                start_line: 12,
                severity: 'high',
                content: '存量 OCR 提示存在拼接 SQL 风险',
              },
            ],
          },
        }),
      );
      return;
    }

    if (pathname === '/api/jobs') {
      await route.fulfill(
        jsonResponse({
          items: [
            {
              id: 99,
              repository_name: 'seakoi/open-code-review',
              commit_sha: '9f8e7d6c5b4a',
              effective_status: 'succeeded',
              gate_decision: 'pass',
            },
          ],
          total: 1,
        }),
      );
      return;
    }

    if (pathname === '/api/findings') {
      await route.fulfill(
        jsonResponse({
          items: [
            {
              id: 501,
              path: 'src/query.ts',
              start_line: 12,
              severity: 'high',
              status: 'open',
              content: '禁止原始 SQL 拼接',
            },
          ],
          total: 1,
        }),
      );
      return;
    }

    if (pathname === '/api/issues') {
      await route.fulfill(
        jsonResponse({
          items: [
            {
              id: 701,
              title: '未校验输入导致 SQL 注入',
              severity: 'high',
              status: 'open',
              file_path: 'src/query.ts',
            },
          ],
          total: 1,
        }),
      );
      return;
    }

    if (pathname === '/api/feedback-tickets') {
      await route.fulfill(jsonResponse([]));
      return;
    }

    if (pathname === '/api/feedback-stats') {
      await route.fulfill(
        jsonResponse({ total: 0, helpful: 0, false_positive: 0 }),
      );
      return;
    }

    if (pathname === '/api/analytics/effectiveness') {
      await route.fulfill(jsonResponse({ window_days: 7, total_jobs: 12 }));
      return;
    }

    if (pathname === '/api/premerge-reviews') {
      await route.fulfill(
        jsonResponse([
          {
            id: 301,
            repository_name: 'seakoi/core-service',
            mr_iid: 77,
            title: 'feat: 补齐幂等校验',
            source_branch: 'feat/idempotent',
            target_branch: 'main',
            status: 'passed',
            gate_decision: 'pass',
          },
        ]),
      );
      return;
    }

    if (pathname === '/api/premerge-reviews/301') {
      await route.fulfill(
        jsonResponse({ id: 301, gate_decision: 'pass', checked_commits: 2 }),
      );
      return;
    }

    if (pathname === '/api/events') {
      await route.fulfill(
        jsonResponse([
          {
            id: 88,
            repository_name: 'seakoi/open-code-review',
            event_type: 'merge_request',
            commit_sha: 'a1b2c3d4e5f6',
            status: 'processed',
          },
        ]),
      );
      return;
    }

    if (pathname === '/api/repositories') {
      await route.fulfill(
        jsonResponse([
          {
            id: 1,
            name: 'open-code-review',
            gitlab_url: 'https://gitlab.example.com',
            path_with_namespace: 'seakoi/open-code-review',
            target_branch: 'main',
            enabled: true,
          },
        ]),
      );
      return;
    }

    if (pathname === '/api/operations') {
      await route.fulfill(
        jsonResponse({
          execution_jobs: { queued: 0, running: 1 },
          jobs: { failed: 0, partial: 0 },
          deliveries: { sent: 8, failed: 0 },
          disk_free_bytes: 50 * 1024 ** 3,
          backup: { healthy: true, age_seconds: 1800 },
          alerts: [],
          scheduler: {
            running_model_tasks: 1,
            applied_concurrency: 4,
            config_version: 1,
            worker_nodes: [
              {
                worker_id: 'worker-e2e-1',
                host_label: 'mac-mini',
                pid: 4321,
                alive: true,
                heartbeat_age_seconds: 2,
              },
            ],
          },
        }),
      );
      return;
    }

    if (pathname === '/api/operations/performance') {
      await route.fulfill(
        jsonResponse({
          window: '7d',
          generated_at: '2026-12-17T08:00:00Z',
          summary: {
            total_jobs: 12,
            completed_jobs: 11,
            failed_jobs: 1,
            failure_rate: 0.083,
            retried_jobs: 1,
            retry_rate: 0.083,
            rate_limited_jobs: 0,
            e2e_p50_seconds: 32,
            e2e_p95_seconds: 95,
            e2e_samples: 11,
            queue_p50_seconds: 3,
            queue_p95_seconds: 12,
            queue_samples: 11,
            execution_p50_seconds: 29,
            execution_p95_seconds: 83,
            execution_samples: 11,
            total_tokens: 120000,
            total_costs: [{ currency: 'CNY', total: '3.20' }],
          },
          stage_breakdown: [
            {
              key: 'model_review',
              label: '模型评审',
              avg_seconds: 28,
              p50_seconds: 25,
              p95_seconds: 78,
              share: 0.85,
              samples: 11,
            },
          ],
          bottleneck: '主要耗时集中在模型评审阶段',
          slowest_jobs: [],
          system_health: {
            api: {
              sample_count: 20,
              p50_ms: 15,
              p95_ms: 48,
              slow_count: 0,
              slow_threshold_ms: 500,
              slow_routes: [],
            },
            database: null,
            workers: {
              active_nodes: 1,
              model_concurrency_limit: 4,
              running_jobs: 1,
              queued_jobs: 0,
            },
          },
        }),
      );
      return;
    }

    if (pathname === '/api/alerts') {
      await route.fulfill(jsonResponse({ deliveries: [] }));
      return;
    }

    if (pathname === '/api/worker-scheduler/config') {
      await route.fulfill(
        jsonResponse({ max_concurrency: 4, poll_interval_seconds: 5 }),
      );
      return;
    }

    if (pathname === '/api/auth/mode') {
      await route.fulfill(jsonResponse({ mode: 'local' }));
      return;
    }

    if (pathname === '/api/auth/users') {
      await route.fulfill(
        jsonResponse([
          { id: 1, username: 'admin', role: 'admin', source: 'local' },
        ]),
      );
      return;
    }

    if (pathname === '/api/auth/ldap') {
      await route.fulfill(jsonResponse({ enabled: false }));
      return;
    }

    if (pathname === '/api/task-search') {
      await route.fulfill(
        jsonResponse({
          items: [
            {
              id: 99,
              repository_id: 1,
              repository_name: 'seakoi/open-code-review',
              mr_iid: 88,
              target_branch: 'main',
              commit_sha: '9f8e7d6c5b4a',
              commit_author: 'alice',
              status: 'complete',
              gate_decision: 'blocked_findings',
              finding_count: 1,
              pending_feedback_count: 1,
              attempts: 1,
            },
          ],
          total: 1,
          page: 1,
          page_size: 25,
          status_counts: { total: 1, complete: 1 },
          feedback_counts: { pending: 1, handled: 0 },
          gate_blocked_count: 1,
        }),
      );
      return;
    }

    if (pathname === '/api/jobs/99/neighbors') {
      await route.fulfill(jsonResponse({ previous_id: null, next_id: null }));
      return;
    }

    if (pathname === '/api/jobs/99/recovery-eligibility') {
      await route.fulfill(
        jsonResponse({ eligible: false, reason: '无失败文件' }),
      );
      return;
    }

    if (
      pathname === '/api/jobs/99/recoveries' ||
      pathname === '/api/jobs/99/recovery-deliveries' ||
      pathname === '/api/mr-backfills' ||
      pathname === '/api/review-authors'
    ) {
      await route.fulfill(jsonResponse([]));
      return;
    }

    if (pathname === '/api/event-search') {
      await route.fulfill(
        jsonResponse({
          items: [
            {
              id: 88,
              repository_name: 'seakoi/open-code-review',
              mr_iid: 42,
              merge_sha: 'a1b2c3d4e5f6',
              latest_job_id: 99,
              created_at: '2026-12-17T08:00:00Z',
              status: 'done',
            },
          ],
          total: 1,
          page: 1,
          page_size: 25,
          status_counts: { total: 1, done: 1 },
        }),
      );
      return;
    }

    if (pathname === '/api/agent-capabilities') {
      await route.fulfill(
        jsonResponse({
          default_scheme_id: 1,
          schemes: [
            {
              id: 1,
              name: '存量安全审查基线 v1',
              published: true,
              is_default: true,
            },
          ],
          skills: [
            {
              id: 10,
              name: 'sql-guard',
              pattern: '**/*.ts',
              body: '检查 SQL 拼接注入风险',
            },
          ],
          services: [],
        }),
      );
      return;
    }

    if (pathname === '/api/agent/shadow-settings') {
      await route.fulfill(jsonResponse({ auto_shadow_enabled: true }));
      return;
    }

    if (pathname === '/api/agent/evolution/dashboard') {
      await route.fulfill(
        jsonResponse({ parity_rate: '92.5%', total_samples: 18 }),
      );
      return;
    }

    if (
      pathname === '/api/agent/evolution/runs' ||
      pathname === '/api/agent/evolution/samples'
    ) {
      await route.fulfill(jsonResponse([]));
      return;
    }

    if (pathname === '/api/jobs/99/agent-comparisons') {
      await route.fulfill(
        jsonResponse({
          pilot_enabled: false,
          items: [{ id: 501, status: 'completed' }],
        }),
      );
      return;
    }

    if (pathname === '/api/jobs/99/agent-comparisons/501') {
      await route.fulfill(
        jsonResponse({
          id: 501,
          status: 'completed',
          ocr: {
            findings: [
              { id: 'o1', path: 'src/query.ts', title: 'SQL 拼接风险' },
            ],
          },
          agent: {
            findings: [
              { id: 'a1', path: 'src/query.ts', title: '禁止 $queryRawUnsafe' },
            ],
          },
        }),
      );
      return;
    }

    if (pathname === '/api/review-rules') {
      await route.fulfill(
        jsonResponse({
          global: {
            include: ['src/**/*'],
            exclude: [],
            rules: [
              {
                path: 'src/**/*.ts',
                rule: '严格类型检查',
                merge_system_rule: true,
              },
            ],
          },
          repositories: [],
        }),
      );
      return;
    }

    if (pathname === '/api/review-rules/global/revisions') {
      await route.fulfill(jsonResponse([]));
      return;
    }

    if (pathname === '/api/config-history-search') {
      await route.fulfill(jsonResponse({ items: [], total: 0 }));
      return;
    }

    if (pathname === '/api/operations/performance') {
      await route.fulfill(jsonResponse({ window: '24h', p50_seconds: 12 }));
      return;
    }

    if (
      pathname === '/api/audit-logs' ||
      pathname === '/api/config-history' ||
      pathname === '/api/model-profiles' ||
      pathname === '/api/feishu-targets' ||
      pathname === '/api/notification-targets'
    ) {
      await route.fulfill(jsonResponse([]));
      return;
    }

    if (pathname === '/api/model-profile-usage') {
      await route.fulfill(jsonResponse({}));
      return;
    }

    await route.fulfill(jsonResponse({}));
  });
}

test.describe('OpenCodeReview v2 全量工作台端到端回归', () => {
  test('配置历史按本地日期查询并支持跳页、调整每页条数和返回', async ({
    page,
  }) => {
    await installWorkbenchMocks(page);
    await page.route('**/legacy-api/api/config-history-search?*', (route) => {
      const query = new URL(route.request().url()).searchParams;
      const current = Number(query.get('page'));
      return route.fulfill(
        jsonResponse({
          items: [
            {
              id: current,
              object_id: 1,
              action: 'updated',
              actor: 'admin',
              changes: [],
            },
          ],
          total: 120,
        }),
      );
    });
    await page.goto('/config-history');
    const start = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return (
        url.pathname.endsWith('/api/config-history-search') &&
        url.searchParams.has('since')
      );
    });
    await page.getByLabel('起始日期').fill('2026-12-01');
    const since = await page.evaluate(() =>
      new Date(2026, 11, 1).toISOString(),
    );
    expect(new URL((await start).url()).searchParams.get('since')).toBe(since);

    const end = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return (
        url.pathname.endsWith('/api/config-history-search') &&
        url.searchParams.has('until')
      );
    });
    await page.getByLabel('结束日期').fill('2026-12-03');
    const until = await page.evaluate(() =>
      new Date(2026, 11, 3, 23, 59).toISOString(),
    );
    const range = new URL((await end).url()).searchParams;
    expect(range.get('since')).toBe(since);
    expect(range.get('until')).toBe(until);

    const pagination = page.getByRole('navigation', { name: '配置历史分页' });
    await pagination.getByLabel('跳转页码').fill('3');
    await pagination.getByRole('button', { name: '跳转' }).click();
    await expect(pagination).toContainText('第 3 / 5 页');
    await pagination.getByLabel('每页条数').selectOption('50');
    await expect(pagination).toContainText('第 1 / 3 页');
    await page.goBack();
    await expect(pagination).toContainText('第 3 / 5 页');
    await expect(page.getByLabel('结束日期')).toHaveValue('2026-12-03');
  });

  test('反馈联动读取失败时禁止保存，恢复后按对象展示设置和检测结果', async ({
    page,
  }) => {
    await installWorkbenchMocks(page);
    let reads = 0;
    const revisions: number[] = [];
    let savedConfig = {
      version: 3,
      platform_enabled: true,
      repository_enabled: false,
      local_base_branch: 'master',
      has_gitlab_token: true,
    };
    await page.route('**/legacy-api/api/feedback/config', (route) => {
      if (route.request().method() === 'PUT') {
        const payload = route.request().postDataJSON();
        revisions.push(payload.expected_version);
        expect(payload).not.toHaveProperty('gitlab_token');
        savedConfig = {
          ...savedConfig,
          repository_enabled: payload.repository_enabled,
          version: savedConfig.version + 1,
        };
        return route.fulfill(jsonResponse(savedConfig));
      }
      reads += 1;
      return route.fulfill(
        reads === 1
          ? jsonResponse({ detail: '无法加载保存的设置' }, {}, 503)
          : jsonResponse(savedConfig),
      );
    });
    await page.route('**/legacy-api/api/feedback/config/test-local', (route) =>
      route.fulfill(
        jsonResponse({
          repo_path: '/demo/repository',
          base_branch: 'master',
          head_sha: 'a1b2c3d4',
        }),
      ),
    );
    await page.goto('/settings?tab=feedback');
    const panel = page.getByRole('tabpanel', { name: '优化反馈联动' });
    await expect(panel.getByRole('alert')).toContainText('无法加载保存的设置');
    await expect(
      page.getByRole('button', { name: '保存反馈联动配置' }),
    ).toBeHidden();
    await page.getByRole('button', { name: '重试' }).click();
    await expect(
      page.getByRole('heading', { name: '本平台 · 本地 Git' }),
    ).toBeVisible();
    const repository = page.getByRole('region', { name: '业务项目 · GitLab' });
    await expect(
      repository.getByRole('checkbox', { name: '自动创建 GitLab Draft MR' }),
    ).toBeHidden();
    await repository
      .getByRole('checkbox', { name: '允许提交业务项目反馈' })
      .check();
    await expect(
      repository.getByRole('checkbox', { name: '自动创建 GitLab Draft MR' }),
    ).toBeVisible();
    await page.getByRole('button', { name: '检测本地仓库' }).click();
    await expect(page.getByRole('status')).toContainText('/demo/repository');
    await expect(page.getByRole('status')).toContainText('master @ a1b2c3d4');
    const save = page.getByRole('button', { name: '保存反馈联动配置' });
    await save.click();
    await expect(page.getByRole('status')).toContainText('配置已保存');
    await repository
      .getByRole('checkbox', { name: '允许提交业务项目反馈' })
      .uncheck();
    await save.click();
    await expect.poll(() => revisions).toEqual([3, 4]);
  });

  test('存量反馈与设置链接保留筛选，设置标签可用浏览器返回', async ({
    page,
  }) => {
    await installWorkbenchMocks(page);
    await page.route('**/legacy-api/api/feedback/targets', (route) =>
      route.fulfill(jsonResponse([{ id: 1, name: 'open-code-review' }])),
    );
    const request = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return (
        url.pathname.endsWith('/api/feedback') &&
        url.searchParams.get('q') === 'timeout'
      );
    });
    await page.goto('/feedback?target=repo%3A1&q=timeout');
    await expect(page.getByLabel('目标项目筛选')).toHaveValue('repo:1');
    const params = new URL((await request).url()).searchParams;
    expect(params.get('target_scope')).toBe('repository');
    expect(params.get('repository_id')).toBe('1');
    await page.getByLabel('目标项目筛选').selectOption('platform');
    await expect(page).toHaveURL(/target=platform/);
    await page.goBack();
    await expect(page.getByLabel('目标项目筛选')).toHaveValue('repo:1');

    await page.goto('/settings?tab=rules&repository=1');
    await expect(page).toHaveURL(/\/review-rules\?repository=1$/);
    await page.goto('/settings?tab=agent&agent_section=mcp');
    await expect(
      page.getByRole('tab', { name: '能力库 (Skill / MCP)' }),
    ).toHaveAttribute('aria-selected', 'true');
    await page.goto('/settings');
    await page.getByRole('tab', { name: '飞书通知' }).click();
    await expect(page).toHaveURL(/tab=feishu/);
    await page.goBack();
    await expect(page.getByRole('tab', { name: '评审模型' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('待重新测试项目可筛选并可查看、隐藏和复制 Webhook Token', async ({
    page,
  }) => {
    await installWorkbenchMocks(page);
    await page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.route('**/legacy-api/api/repository-readiness', (route) =>
      route.fulfill(
        jsonResponse([{ repository_id: 1, status: 'needs_check' }]),
      ),
    );
    let tokenReads = 0;
    await page.route(
      '**/legacy-api/api/repositories/1/webhook-token',
      (route) => {
        tokenReads += 1;
        return route.fulfill(
          jsonResponse({ webhook_token: 'fixture-webhook-token' }),
        );
      },
    );
    await page.goto(
      '/repositories?repo_readiness=needs_check&repo_q=open-code-review',
    );
    await expect(page.getByLabel('接入状态筛选')).toHaveValue('needs_check');
    await expect(page.getByLabel('搜索仓库')).toHaveValue('open-code-review');
    const row = page.getByRole('row', { name: /open-code-review/ });
    await expect(row.getByRole('button', { name: '待重新测试' })).toBeVisible();
    await page.getByRole('button', { name: '查看接入诊断' }).click();
    await expect(
      page.getByRole('tabpanel', { name: '接入诊断' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(
      /repo_readiness=needs_check&repo_q=open-code-review$/,
    );
    await row.getByRole('button', { name: '接入信息' }).click();
    const drawer = page.getByRole('dialog', { name: /接入信息/ });
    const token = drawer.getByRole('textbox', { name: 'Webhook Token' });
    await expect(token).toBeHidden();
    expect(tokenReads).toBe(0);
    await drawer.getByRole('button', { name: '复制 Webhook Token' }).click();
    await expect(drawer.getByRole('status')).toHaveText('已复制');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'fixture-webhook-token',
    );
    await expect(token).toBeHidden();
    await drawer.getByRole('button', { name: '查看 Webhook Token' }).click();
    await expect(token).toHaveValue('fixture-webhook-token');
    await drawer.getByRole('button', { name: '隐藏 Webhook Token' }).click();
    await expect(token).toBeHidden();
  });

  test('模型高级输入和 LDAP 配置按需展开', async ({ page }) => {
    await installWorkbenchMocks(page);
    await page.goto('/settings');
    await page.getByRole('button', { name: '新增模型' }).click();
    const model = page.getByRole('dialog');
    await expect(model.getByLabel('Base URL')).toBeHidden();
    await model.getByText('自定义服务端点', { exact: true }).click();
    await expect(model.getByLabel('Base URL')).toBeVisible();
    await expect(model.getByLabel('币种', { exact: true })).toBeHidden();
    await model.getByText('费用估算单价', { exact: true }).click();
    await expect(model.getByLabel('币种', { exact: true })).toBeVisible();
    await page.goto('/settings?tab=users');
    await expect(
      page.getByRole('textbox', { name: 'LDAP Server URL' }),
    ).toBeHidden();
    await page.getByRole('button', { name: '展开 OpenLDAP 配置' }).click();
    await expect(
      page.getByRole('textbox', { name: 'LDAP Server URL' }),
    ).toBeVisible();
  });

  test('首页直接呈现 1:1 左侧可折叠侧边栏与项目总览', async ({ page }) => {
    await installWorkbenchMocks(page);
    await page.goto('/');

    await expect(
      page.getByRole('heading', { name: '项目总览', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: '评审任务' }).first(),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: '自建 Agent' })).toBeVisible();
    await expect(page.getByRole('link', { name: '运行监控' })).toBeVisible();
    await expect(page.getByText('评审完成率')).toBeVisible();
    await expect(
      page.getByText('seakoi/open-code-review').first(),
    ).toBeVisible();
  });

  test('Mastra 评审页展示切流指标条与 Shadow 双栏对比抽屉', async ({
    page,
  }) => {
    await installWorkbenchMocks(page);
    await page.goto('/agent-reviews');

    await expect(
      page.getByRole('heading', { name: 'Mastra 异步代码评审' }),
    ).toBeVisible();
    await expect(
      page.getByText('seakoi/open-code-review').first(),
    ).toBeVisible();

    await page.getByRole('button', { name: '详情' }).first().click();
    await expect(page.getByText('Mastra 评审详情')).toBeVisible();
    await expect(page.getByText('禁止使用 $queryRawUnsafe')).toBeVisible();

    await page.getByRole('tab', { name: /Shadow 双栏对比/ }).click();
    await expect(
      page.getByText('存量 OCR 提示存在拼接 SQL 风险'),
    ).toBeVisible();
  });

  test('新迁入的预合入、事件、运维、用户与仓库接入页均可正常渲染交互', async ({
    page,
  }) => {
    await installWorkbenchMocks(page);

    await page.goto('/premerge');
    await expect(page.getByText('seakoi/core-service !77')).toBeVisible();
    await page.getByRole('button', { name: '详情' }).first().click();
    await expect(page.getByText('预合入评审详情 #301')).toBeVisible();

    await page.goto('/events');
    await expect(page.getByText('合并请求 MR')).toBeVisible();

    await page.goto('/operations');
    await expect(page.getByText('初审排队')).toBeVisible();
    await expect(page.getByText('worker-e2e-1')).toBeVisible();
    await expect(page.getByText('模型任务并发设置')).toBeVisible();
    await page.getByRole('tab', { name: '性能分析' }).click();
    await expect(page.getByText('全链路耗时拆解')).toBeVisible();
    await expect(page.getByText('最慢任务 Top 10')).toBeVisible();

    await page.goto('/users');
    await expect(page).toHaveURL(/\/settings\?tab=users$/);
    await expect(
      page.getByRole('tabpanel', { name: '访问权限' }),
    ).toBeVisible();
    await expect(page.getByText('当前鉴权模式：local')).toBeVisible();
    await expect(
      page.getByRole('cell', { name: 'admin', exact: true }).first(),
    ).toBeVisible();
    await page.getByRole('button', { name: '新增账号' }).click();
    const account = page.getByRole('dialog', { name: '添加账号' });
    await expect(account.getByLabel('角色', { exact: true })).toBeVisible();
    await expect(
      account.getByRole('button', { name: '保存账号' }),
    ).toBeVisible();
    expect((await account.boundingBox())?.width).toBe(650);
    await page.keyboard.press('Escape');

    await page.goto('/jobs');
    await expect(
      page.getByRole('heading', { name: '评审任务', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('seakoi/open-code-review').first(),
    ).toBeVisible();
    await page.getByRole('link', { name: '详情' }).first().click();
    await expect(page.getByRole('heading', { name: /任务 #99/ })).toBeVisible();
    await page.getByRole('tab', { name: /双评审对比/ }).click();
    await expect(page.getByText('禁止 $queryRawUnsafe')).toBeVisible();
    await page.getByRole('tab', { name: /文件与历史/ }).click();
    await expect(page.getByText('历史报告与对比')).toBeVisible();

    await page.goto('/agent');
    await expect(
      page.getByText('存量安全审查基线 v1', { exact: true }),
    ).toBeVisible();
    await page.getByRole('tab', { name: '能力库 (Skill / MCP)' }).click();
    await expect(page.getByText('sql-guard')).toBeVisible();
    await page.getByRole('tab', { name: 'Mastra v2 引擎' }).click();
    await expect(page.getByText('默认安全审查方案')).toBeVisible();

    await page.goto('/review-rules?draft_path=src%2Fauth.ts&draft_rule=check');
    await expect(page.locator('input[value="src/**/*.ts"]')).toBeVisible();
    await expect(page).toHaveURL(/\/review-rules$/);
    await expect(page.locator('input[value="src/auth.ts"]')).toBeVisible();

    await page.goto('/feedback');
    await page.getByRole('button', { name: '提交反馈' }).click();
    const feedback = page.getByRole('dialog', { name: '提交优化反馈' });
    await expect(feedback.getByLabel('优先级')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(feedback).toBeHidden();

    await page.goto('/config-history');
    await expect(
      page.getByRole('heading', { name: '配置历史', exact: true }),
    ).toBeVisible();

    await page.goto('/repositories');
    await page.getByRole('button', { name: '新增仓库' }).click();
    const create = page.getByRole('dialog', { name: '新增 GitLab 项目' });
    await expect(
      create.getByRole('button', { name: '保存仓库' }),
    ).toBeDisabled();
    await page.route(
      /\/legacy-api\/api\/repository-query-sessions(?:\/|$)/,
      (route) => {
        const path = new URL(route.request().url()).pathname;
        return route.fulfill(
          jsonResponse(
            path.endsWith('/branches')
              ? { id: 82 }
              : { session_id: 'repo-fixture', id: 81 },
            {},
            route.request().method() === 'POST' ? 202 : 200,
          ),
        );
      },
    );
    let metadataReads = 0;
    await page.route('**/legacy-api/api/repository-discoveries/*', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/81') && metadataReads++ === 0) {
        return route.fulfill(jsonResponse({ status: 'queued', result: null }));
      }
      const result = path.endsWith('/81')
        ? {
            name: '已识别仓库',
            project_id: 20,
            path_with_namespace: 'demo/identified',
            gitlab_url: 'https://gitlab.example.test',
            remote_url: 'https://gitlab.example.test/demo/identified.git',
            target_branch: 'main',
          }
        : {
            items: [
              { name: 'main', default: true },
              { name: 'release', default: false },
            ],
            next_page: null,
          };
      return route.fulfill(jsonResponse({ status: 'passed', result }));
    });
    await create
      .getByLabel('仓库地址')
      .fill('https://gitlab.example.test/demo/identified.git');
    await create
      .getByLabel('GitLab Token', { exact: true })
      .fill('fixture-token');
    await expect(create.getByText('已识别仓库', { exact: true })).toBeVisible();
    await create
      .getByRole('checkbox', { name: 'release', exact: true })
      .check();
    await expect(
      create.getByRole('button', { name: '保存仓库' }),
    ).toBeEnabled();
    const saveRequests: string[] = [];
    await page.route('**/legacy-api/api/repositories/preflight', (route) => {
      saveRequests.push('preflight');
      return route.fulfill(jsonResponse({ ok: true }));
    });
    await page.route('**/legacy-api/api/repositories', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      saveRequests.push('create');
      expect(route.request().postDataJSON()).toMatchObject({
        name: '已识别仓库',
        project_id: 20,
        query_session_id: 'repo-fixture',
        target_branches: ['main', 'release'],
        premerge_enabled: true,
        enable_default_branch_pushes: true,
      });
      return route.fulfill(jsonResponse({ id: 1 }, {}, 201));
    });
    await create.getByRole('button', { name: '保存仓库' }).click();
    await expect(create).toBeHidden();
    expect(saveRequests).toEqual(['preflight', 'create']);
    await expect(page).toHaveURL(/repository=1&section=connection/);

    const repository = page.getByRole('row', { name: /open-code-review/ });
    const config = page.getByRole('dialog', {
      name: /项目配置 · open-code-review/,
    });
    await expect(config).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(config).toBeHidden();
    await repository.getByRole('button', { name: '编辑' }).click();
    await expect(config.getByRole('tab')).toHaveCount(5);
    await config.getByRole('tab', { name: '结果发布' }).click();
    await expect(
      config.getByRole('tabpanel', { name: '结果发布' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(config).toBeHidden();
    await repository.getByRole('button', { name: '接入信息' }).click();
    const access = page.getByRole('dialog', {
      name: 'open-code-review · 接入信息',
    });
    await expect(access).toBeVisible();
    const accessBounds = await access.boundingBox();
    expect(accessBounds?.width).toBe(378);
  });
});
