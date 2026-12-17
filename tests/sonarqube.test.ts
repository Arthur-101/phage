import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SONAR_HOST_URL,
  fetchOpenIssues,
  fetchQualityGateStatus,
  fetchWeakFiles,
  loadSonarConfigFromEnv,
  verifySonarQualityGate,
  type SonarConfig,
} from '../src/tools/sonarqube.js';

interface FetchCall {
  url: string;
  authorization: string | undefined;
  accept: string | undefined;
}

type RouteHandler = (url: URL, call: FetchCall) => Response | Promise<Response>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}

function headerValue(headers: HeadersInit | undefined, name: string): string | undefined {
  if (headers === undefined) {
    return undefined;
  }
  const normalized = new Headers(headers);
  return normalized.get(name) ?? undefined;
}

function createFetchMock(
  handler: RouteHandler,
): { config: SonarConfig; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const call: FetchCall = {
      url,
      authorization: headerValue(init?.headers, 'Authorization'),
      accept: headerValue(init?.headers, 'Accept'),
    };
    calls.push(call);
    return handler(new URL(url), call);
  };
  const config: SonarConfig = {
    hostUrl: DEFAULT_SONAR_HOST_URL,
    token: 'test-token',
    projectKey: 'test-project',
    organization: 'test-org',
    fetchImpl,
  };
  return { config, calls };
}

function measure(metric: string, value: string): { metric: string; value: string } {
  return { metric, value };
}

describe('loadSonarConfigFromEnv', () => {
  it('uses defaults and trims trailing slashes from the host url', () => {
    const config = loadSonarConfigFromEnv(
      {},
      { token: ' tok ', projectKey: ' proj ' },
    );
    expect(config).toEqual({
      hostUrl: DEFAULT_SONAR_HOST_URL,
      token: 'tok',
      projectKey: 'proj',
    });

    const withHost = loadSonarConfigFromEnv({
      SONAR_HOST_URL: '  https://sonar.example.com///  ',
      SONAR_TOKEN: 'abc',
      SONAR_PROJECT_KEY: 'key',
      SONAR_ORGANIZATION: 'my-org',
    });
    expect(withHost).toEqual({
      hostUrl: 'https://sonar.example.com',
      token: 'abc',
      projectKey: 'key',
      organization: 'my-org',
    });
  });

  it('prefers overrides over environment values', () => {
    const fetchImpl: typeof fetch = () => Promise.resolve(new Response('{}'));
    const config = loadSonarConfigFromEnv(
      {
        SONAR_HOST_URL: 'https://env.example.com',
        SONAR_TOKEN: 'env-token',
        SONAR_PROJECT_KEY: 'env-key',
        SONAR_ORGANIZATION: 'env-org',
      },
      {
        hostUrl: 'https://override.example.com/',
        token: 'override-token',
        projectKey: 'override-key',
        organization: 'override-org',
        fetchImpl,
      },
    );
    expect(config).toEqual({
      hostUrl: 'https://override.example.com',
      token: 'override-token',
      projectKey: 'override-key',
      organization: 'override-org',
      fetchImpl,
    });
  });

  it('throws when token or project key is missing or blank', () => {
    expect(() => loadSonarConfigFromEnv({ SONAR_PROJECT_KEY: 'p' })).toThrow(/token/i);
    expect(() => loadSonarConfigFromEnv({ SONAR_TOKEN: '   ', SONAR_PROJECT_KEY: 'p' })).toThrow(
      /token/i,
    );
    expect(() => loadSonarConfigFromEnv({ SONAR_TOKEN: 't' })).toThrow(/project key/i);
    expect(() => loadSonarConfigFromEnv({ SONAR_TOKEN: 't', SONAR_PROJECT_KEY: '  ' })).toThrow(
      /project key/i,
    );
  });
});

describe('fetchWeakFiles', () => {
  it('computes risk scores, filters excluded files, and ranks results', async () => {
    const { config, calls } = createFetchMock((url) => {
      expect(url.pathname).toBe('/api/measures/component_tree');
      expect(url.searchParams.get('component')).toBe('test-project');
      expect(url.searchParams.get('qualifiers')).toBe('FIL');
      expect(url.searchParams.get('metricKeys')).toBe(
        'coverage,branch_coverage,cognitive_complexity,ncloc',
      );
      return jsonResponse({
        paging: { total: 9 },
        components: [
          {
            key: 'test-project:src/low.ts',
            path: 'src/low.ts',
            measures: [
              measure('coverage', '80'),
              measure('branch_coverage', '60'),
              measure('cognitive_complexity', '5'),
              measure('ncloc', '40'),
            ],
          },
          {
            key: 'test-project:src/fallback.ts',
            path: 'src/fallback.ts',
            measures: [
              measure('coverage', '25'),
              measure('cognitive_complexity', '10'),
              measure('ncloc', '30'),
            ],
          },
          {
            key: 'test-project:src/b.ts',
            path: 'src/b.ts',
            measures: [
              measure('coverage', '50'),
              measure('branch_coverage', '50'),
              measure('cognitive_complexity', '10'),
              measure('ncloc', '20'),
            ],
          },
          {
            key: 'test-project:src/a.ts',
            path: 'src/a.ts',
            measures: [
              measure('coverage', '50'),
              measure('branch_coverage', '50'),
              measure('cognitive_complexity', '10'),
              measure('ncloc', '10'),
            ],
          },
          {
            key: 'test-project:src/a.test.ts',
            path: 'src/a.test.ts',
            measures: [measure('cognitive_complexity', '99')],
          },
          {
            key: 'test-project:tests/helper.ts',
            path: 'tests/helper.ts',
            measures: [measure('cognitive_complexity', '99')],
          },
          {
            key: 'test-project:src/index.ts',
            path: 'src/index.ts',
            measures: [measure('cognitive_complexity', '99')],
          },
          {
            key: 'test-project:src/types.d.ts',
            path: 'src/types.d.ts',
            measures: [measure('cognitive_complexity', '99')],
          },
          {
            key: 'test-project:README.md',
            path: 'README.md',
            measures: [measure('cognitive_complexity', '99')],
          },
        ],
      });
    });

    const results = await fetchWeakFiles(config);

    expect(calls[0]?.authorization).toBe('Bearer test-token');
    expect(calls[0]?.accept).toBe('application/json');
    expect(results.map((file) => file.path)).toEqual([
      'src/fallback.ts',
      'src/a.ts',
      'src/b.ts',
      'src/low.ts',
    ]);
    expect(results[1]).toEqual({
      key: 'test-project:src/a.ts',
      path: 'src/a.ts',
      ncloc: 10,
      coverage: 50,
      branchCoverage: 50,
      cognitiveComplexity: 10,
      riskScore: 500,
    });
    expect(results[0]).toEqual({
      key: 'test-project:src/fallback.ts',
      path: 'src/fallback.ts',
      ncloc: 30,
      coverage: 25,
      branchCoverage: 25,
      cognitiveComplexity: 10,
      riskScore: 750,
    });
  });

  it('paginates, applies limit, and can include index files when requested', async () => {
    const { config, calls } = createFetchMock((url) => {
      const page = url.searchParams.get('p');
      if (page === '1') {
        return jsonResponse({
          paging: { total: 3 },
          components: [
            {
              key: 'p:src/index.ts',
              path: 'src/index.ts',
              measures: [measure('branch_coverage', '0'), measure('cognitive_complexity', '30')],
            },
            {
              key: 'p:src/b.ts',
              path: 'src/b.ts',
              measures: [measure('branch_coverage', '10'), measure('cognitive_complexity', '10')],
            },
          ],
        });
      }
      return jsonResponse({
        paging: { total: 3 },
        components: [
          {
            key: 'p:src/c.ts',
            path: 'src/c.ts',
            measures: [measure('branch_coverage', '20'), measure('cognitive_complexity', '20')],
          },
        ],
      });
    });

    const all = await fetchWeakFiles(config, { pageSize: 2, excludeIndexFiles: false });
    expect(calls).toHaveLength(2);
    expect(all.map((file) => file.path)).toEqual(['src/index.ts', 'src/c.ts', 'src/b.ts']);

    const limited = await fetchWeakFiles(config, {
      pageSize: 2,
      excludeIndexFiles: false,
      limit: 2,
    });
    expect(limited.map((file) => file.path)).toEqual(['src/index.ts', 'src/c.ts']);
  });

  it('falls back to querying without branch on a 404 branch error', async () => {
    const { config, calls } = createFetchMock((url) => {
      if (url.searchParams.get('branch') === 'feature/x') {
        return textResponse('Branch feature/x not found', 404);
      }
      return jsonResponse({
        paging: { total: 1 },
        components: [
          {
            key: 'p:src/a.ts',
            path: 'src/a.ts',
            measures: [measure('branch_coverage', '0'), measure('cognitive_complexity', '2')],
          },
        ],
      });
    });

    const results = await fetchWeakFiles(config, { branch: 'feature/x' });

    expect(results).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]?.url ?? '').searchParams.get('branch')).toBe('feature/x');
    expect(new URL(calls[1]?.url ?? '').searchParams.has('branch')).toBe(false);
  });

  it('throws descriptive errors on HTTP failures and invalid JSON', async () => {
    const httpError = createFetchMock(() => textResponse('Invalid token', 401));
    await expect(fetchWeakFiles(httpError.config)).rejects.toThrow(/401.*Invalid token/);

    const badJson = createFetchMock(() => textResponse('not-json', 200));
    await expect(fetchWeakFiles(badJson.config)).rejects.toThrow(/invalid JSON/i);
  });
});

describe('fetchOpenIssues', () => {
  it('paginates open issues and maps fields', async () => {
    const { config, calls } = createFetchMock((url) => {
      expect(url.pathname).toBe('/api/issues/search');
      expect(url.searchParams.get('componentKeys')).toBe('test-project');
      expect(url.searchParams.get('resolved')).toBe('false');
      const page = url.searchParams.get('p');
      if (page === '1') {
        return jsonResponse({
          total: 3,
          issues: [
            {
              key: 'i1',
              rule: 'typescript:S1',
              severity: 'MAJOR',
              component: 'test-project:src/a.ts',
              message: 'First',
              type: 'CODE_SMELL',
              line: 12,
              status: 'OPEN',
            },
            {
              key: 'i2',
              rule: 'typescript:S2',
              severity: 'MINOR',
              component: 'test-project:src/b.ts',
              message: 'Second',
            },
          ],
        });
      }
      return jsonResponse({
        total: 3,
        issues: [
          {
            key: 'i3',
            rule: 'typescript:S3',
            severity: 'BLOCKER',
            component: 'test-project:src/c.ts',
            message: 'Third',
          },
        ],
      });
    });

    const result = await fetchOpenIssues(config, { pageSize: 2 });

    expect(calls).toHaveLength(2);
    expect(result.total).toBe(3);
    expect(result.branchFallbackUsed).toBe(false);
    expect(result.issues.map((issue) => issue.key)).toEqual(['i1', 'i2', 'i3']);
    expect(result.issues[0]).toEqual({
      key: 'i1',
      rule: 'typescript:S1',
      severity: 'MAJOR',
      component: 'test-project:src/a.ts',
      message: 'First',
      type: 'CODE_SMELL',
      line: 12,
      status: 'OPEN',
    });
  });

  it('reads total from paging.total when top-level total is absent', async () => {
    const { config } = createFetchMock(() =>
      jsonResponse({
        paging: { total: 7 },
        issues: [
          {
            key: 'i1',
            rule: 'typescript:S1',
            severity: 'MAJOR',
            component: 'test-project:src/a.ts',
            message: 'Issue via paging.total',
          },
        ],
      }),
    );

    const result = await fetchOpenIssues(config, { pageSize: 10 });
    expect(result.total).toBe(7);
    expect(result.issues).toHaveLength(1);
  });

  it('falls back without branch on HTTP 400 and respects maxPages', async () => {
    const { config, calls } = createFetchMock((url) => {
      if (url.searchParams.get('branch') === 'main') {
        return textResponse('Branch parameter is not supported', 400);
      }
      return jsonResponse({
        total: 5,
        issues: [
          {
            key: 'i1',
            rule: 'r',
            severity: 'MAJOR',
            component: 'c:src/a.ts',
            message: 'm',
          },
        ],
      });
    });

    const result = await fetchOpenIssues(config, { branch: 'main', pageSize: 1, maxPages: 1 });

    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]?.url ?? '').searchParams.get('branch')).toBe('main');
    expect(new URL(calls[1]?.url ?? '').searchParams.has('branch')).toBe(false);
    expect(result.branchFallbackUsed).toBe(true);
    expect(result.issues).toHaveLength(1);
    expect(result.total).toBe(5);
  });
});

describe('fetchQualityGateStatus', () => {
  it('returns parsed gate status and conditions', async () => {
    const { config, calls } = createFetchMock((url) => {
      expect(url.pathname).toBe('/api/qualitygates/project_status');
      expect(url.searchParams.get('projectKey')).toBe('test-project');
      return jsonResponse({
        projectStatus: {
          status: 'ERROR',
          conditions: [
            {
              status: 'ERROR',
              metricKey: 'new_coverage',
              comparator: 'LT',
              errorThreshold: '80',
              actualValue: '70.5',
            },
          ],
        },
      });
    });

    const result = await fetchQualityGateStatus(config);

    expect(calls).toHaveLength(1);
    expect(result).toEqual({
      status: 'ERROR',
      conditions: [
        {
          status: 'ERROR',
          metricKey: 'new_coverage',
          comparator: 'LT',
          errorThreshold: '80',
          actualValue: '70.5',
        },
      ],
      branchFallbackUsed: false,
    });
  });

  it('falls back without branch by default and throws when fallback is disallowed', async () => {
    const { config, calls } = createFetchMock((url) => {
      if (url.searchParams.has('branch')) {
        return textResponse('Branch not found', 404);
      }
      return jsonResponse({ projectStatus: { status: 'OK', conditions: [] } });
    });

    const result = await fetchQualityGateStatus(config, { branch: 'feature/x' });
    expect(result).toEqual({ status: 'OK', conditions: [], branchFallbackUsed: true });
    expect(calls).toHaveLength(2);

    const strict = createFetchMock(() => textResponse('Branch not found', 404));
    await expect(
      fetchQualityGateStatus(strict.config, { branch: 'feature/x', allowBranchFallback: false }),
    ).rejects.toThrow(/404/);
  });

  it('maps unknown statuses to NONE and throws on API errors', async () => {
    const unknown = createFetchMock(() => jsonResponse({ projectStatus: { status: 'UNKNOWN' } }));
    await expect(fetchQualityGateStatus(unknown.config)).resolves.toEqual({
      status: 'NONE',
      conditions: [],
      branchFallbackUsed: false,
    });

    const failing = createFetchMock(() => textResponse('Internal error', 500));
    await expect(fetchQualityGateStatus(failing.config)).rejects.toThrow(/500.*Internal error/);
  });
});

describe('verifySonarQualityGate', () => {
  function createVerifyMock(gateStatus: string, openIssuesTotal: number): {
    config: SonarConfig;
  } {
    const { config } = createFetchMock((url) => {
      if (url.pathname === '/api/qualitygates/project_status') {
        return jsonResponse({ projectStatus: { status: gateStatus, conditions: [] } });
      }
      return jsonResponse({ total: openIssuesTotal, issues: [] });
    });
    return { config };
  }

  it('passes on OK with zero new issues', async () => {
    const { config } = createVerifyMock('OK', 0);
    const result = await verifySonarQualityGate(config, {
      baselineOpenIssues: 0,
      maxOpenIssues: 5,
    });

    expect(result.passed).toBe(true);
    expect(result.blockingReasons).toEqual([]);
    expect(result.gateStatus.status).toBe('OK');
    expect(result.openIssuesCount).toBe(0);
    expect(result.issues).toEqual([]);
  });

  it('blocks on ERROR, WARN, and NONE gate statuses', async () => {
    for (const status of ['ERROR', 'WARN', 'NONE']) {
      const { config } = createVerifyMock(status, 0);
      const result = await verifySonarQualityGate(config);
      expect(result.passed).toBe(false);
      expect(result.blockingReasons.join(' ')).toContain(status);
    }
  });

  it('blocks when open issues exceed baselineOpenIssues or maxOpenIssues', async () => {
    const baselineConfig = createVerifyMock('OK', 4).config;
    const baselineResult = await verifySonarQualityGate(baselineConfig, {
      baselineOpenIssues: 3,
    });
    expect(baselineResult.passed).toBe(false);
    expect(baselineResult.blockingReasons.join(' ')).toContain('baseline 3 to 4');

    const maxConfig = createVerifyMock('OK', 6).config;
    const maxResult = await verifySonarQualityGate(maxConfig, { maxOpenIssues: 5 });
    expect(maxResult.passed).toBe(false);
    expect(maxResult.blockingReasons.join(' ')).toContain('max allowed 5');

    const bothConfig = createVerifyMock('ERROR', 6).config;
    const bothResult = await verifySonarQualityGate(bothConfig, {
      baselineOpenIssues: 2,
      maxOpenIssues: 3,
    });
    expect(bothResult.passed).toBe(false);
    expect(bothResult.blockingReasons).toHaveLength(3);
  });

  it('handles API errors by rejecting', async () => {
    const { config } = createFetchMock((url) => {
      if (url.pathname === '/api/qualitygates/project_status') {
        return jsonResponse({ projectStatus: { status: 'OK', conditions: [] } });
      }
      return textResponse('Unauthorized', 401);
    });
    await expect(verifySonarQualityGate(config)).rejects.toThrow(/401.*Unauthorized/);
  });
});
