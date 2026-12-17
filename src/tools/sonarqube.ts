export const DEFAULT_SONAR_HOST_URL = 'https://sonarcloud.io';

export interface SonarConfig {
  hostUrl: string;
  token: string;
  projectKey: string;
  organization?: string;
  fetchImpl?: typeof fetch;
}

export interface WeakFileTarget {
  key: string;
  path: string;
  ncloc: number;
  coverage: number;
  branchCoverage: number;
  cognitiveComplexity: number;
  riskScore: number;
}

export interface SonarIssue {
  key: string;
  rule: string;
  severity: string;
  component: string;
  message: string;
  type?: string;
  line?: number;
  status?: string;
}

export interface QualityGateCondition {
  status: string;
  metricKey: string;
  comparator?: string;
  errorThreshold?: string;
  actualValue?: string;
}

export type QualityGateStatus = 'OK' | 'WARN' | 'ERROR' | 'NONE';

export interface QualityGateStatusResult {
  status: QualityGateStatus;
  conditions: QualityGateCondition[];
  branchFallbackUsed: boolean;
}

export interface QualityGateVerificationResult {
  passed: boolean;
  gateStatus: QualityGateStatusResult;
  openIssuesCount: number;
  issues: SonarIssue[];
  blockingReasons: string[];
}

export class SonarHttpError extends Error {
  readonly status: number;
  readonly bodySnippet: string;

  constructor(status: number, bodySnippet: string, message?: string) {
    super(message ?? `SonarQube request failed with HTTP ${String(status)}: ${bodySnippet}`);
    this.name = 'SonarHttpError';
    this.status = status;
    this.bodySnippet = bodySnippet;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeHostUrl(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  let end = trimmed.length;
  while (end > 0 && trimmed[end - 1] === '/') {
    end -= 1;
  }
  const clean = trimmed.slice(0, end);
  return clean.length > 0 ? clean : DEFAULT_SONAR_HOST_URL;
}

function trimmedOrUndefined(value: string | undefined): string | undefined {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function loadSonarConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<SonarConfig> = {},
): SonarConfig {
  const hostUrl = normalizeHostUrl(overrides.hostUrl ?? env['SONAR_HOST_URL']);
  const token = trimmedOrUndefined(overrides.token ?? env['SONAR_TOKEN']);
  const projectKey = trimmedOrUndefined(overrides.projectKey ?? env['SONAR_PROJECT_KEY']);
  const organization = trimmedOrUndefined(
    overrides.organization ?? env['SONAR_ORGANIZATION'] ?? env['SONAR_ORG'],
  );

  if (token === undefined) {
    throw new Error('Missing SonarQube token: set SONAR_TOKEN or provide config.token.');
  }
  if (projectKey === undefined) {
    throw new Error(
      'Missing SonarQube project key: set SONAR_PROJECT_KEY or provide config.projectKey.',
    );
  }

  const config: SonarConfig = { hostUrl, token, projectKey };
  if (organization !== undefined) {
    config.organization = organization;
  }
  if (overrides.fetchImpl !== undefined) {
    config.fetchImpl = overrides.fetchImpl;
  }
  return config;
}

function buildUrl(config: SonarConfig, path: string, params: URLSearchParams): string {
  if (config.organization !== undefined && !params.has('organization')) {
    params.set('organization', config.organization);
  }
  return `${config.hostUrl}${path}?${params.toString()}`;
}

function snippetOf(body: string): string {
  const collapsed = body.replace(/\s+/g, ' ').trim();
  return collapsed.length > 160 ? `${collapsed.slice(0, 160)}...` : collapsed;
}

async function getJson(
  config: SonarConfig,
  path: string,
  params: URLSearchParams,
): Promise<unknown> {
  const url = buildUrl(config, path, params);
  const fetchImpl = config.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/json',
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new SonarHttpError(response.status, snippetOf(body));
  }
  try {
    return JSON.parse(body) as unknown;
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `SonarQube returned invalid JSON from ${path}: ${reason} | body: ${snippetOf(body)}`,
      { cause: error },
    );
  }
}

function isBranchFallbackError(error: unknown): boolean {
  if (!(error instanceof SonarHttpError)) {
    return false;
  }
  if (error.status !== 400 && error.status !== 404) {
    return false;
  }
  return /branch|not found|component/i.test(`${error.message} ${error.bodySnippet}`);
}

async function withBranchFallback<T>(
  branch: string | undefined,
  allowFallback: boolean,
  run: (branch: string | undefined) => Promise<T>,
): Promise<{ value: T; fallbackUsed: boolean }> {
  try {
    return { value: await run(branch), fallbackUsed: false };
  } catch (error: unknown) {
    if (branch === undefined || !allowFallback || !isBranchFallbackError(error)) {
      throw error;
    }
    return { value: await run(undefined), fallbackUsed: true };
  }
}

const TEST_PATH_PATTERN = /(?:^|\/)(?:tests?|__tests__)\//;
const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const DECLARATION_PATTERN = /\.d\.[cm]?ts$/i;
const JS_TS_PATTERN = /\.[cm]?[jt]sx?$/i;
const INDEX_FILE_PATTERN = /(?:^|\/)index\.[cm]?[jt]sx?$/i;

function isEligibleSourcePath(filePath: string, excludeIndexFiles: boolean): boolean {
  if (TEST_PATH_PATTERN.test(filePath) || TEST_FILE_PATTERN.test(filePath)) {
    return false;
  }
  if (DECLARATION_PATTERN.test(filePath) || !JS_TS_PATTERN.test(filePath)) {
    return false;
  }
  if (excludeIndexFiles && INDEX_FILE_PATTERN.test(filePath)) {
    return false;
  }
  return true;
}

interface RawMeasure {
  metric?: unknown;
  value?: unknown;
}

interface RawComponent {
  key?: unknown;
  path?: unknown;
  name?: unknown;
  measures?: unknown;
}

function measuresToMap(measures: unknown): Map<string, number> {
  const result = new Map<string, number>();
  if (!Array.isArray(measures)) {
    return result;
  }
  for (const raw of measures as RawMeasure[]) {
    if (!isRecord(raw)) {
      continue;
    }
    const metric = asString(raw.metric);
    const value = typeof raw.value === 'string' ? Number.parseFloat(raw.value) : asNumber(raw.value);
    if (metric !== undefined && value !== undefined && Number.isFinite(value)) {
      result.set(metric, value);
    }
  }
  return result;
}

function toWeakFileTarget(component: RawComponent): WeakFileTarget | undefined {
  const key = asString(component.key);
  if (key === undefined) {
    return undefined;
  }
  const filePath = asString(component.path) ?? asString(component.name) ?? key;
  const measures = measuresToMap(component.measures);
  const coverage = measures.get('coverage') ?? 0;
  const branchCoverage = measures.get('branch_coverage') ?? coverage;
  const cognitiveComplexity = measures.get('cognitive_complexity') ?? 0;
  return {
    key,
    path: filePath,
    ncloc: measures.get('ncloc') ?? 0,
    coverage,
    branchCoverage,
    cognitiveComplexity,
    riskScore: Number((cognitiveComplexity * (100 - branchCoverage)).toFixed(2)),
  };
}

function compareWeakFiles(a: WeakFileTarget, b: WeakFileTarget): number {
  if (b.riskScore !== a.riskScore) {
    return b.riskScore - a.riskScore;
  }
  if (b.cognitiveComplexity !== a.cognitiveComplexity) {
    return b.cognitiveComplexity - a.cognitiveComplexity;
  }
  return a.path.localeCompare(b.path);
}

interface ComponentTreePage {
  components: RawComponent[];
  total: number;
  pagingTotal?: number;
}

function parseComponentTreePage(payload: unknown): ComponentTreePage {
  if (!isRecord(payload)) {
    return { components: [], total: 0 };
  }
  const components = Array.isArray(payload['components'])
    ? (payload['components'] as RawComponent[])
    : [];
  const paging = isRecord(payload['paging']) ? payload['paging'] : undefined;
  const total = asNumber(paging?.['total']) ?? components.length;
  return { components, total };
}

export interface FetchWeakFilesOptions {
  branch?: string;
  limit?: number;
  excludeIndexFiles?: boolean;
  pageSize?: number;
}

export async function fetchWeakFiles(
  config: SonarConfig,
  options: FetchWeakFilesOptions = {},
): Promise<WeakFileTarget[]> {
  const pageSize = Math.max(1, options.pageSize ?? 500);
  const excludeIndexFiles = options.excludeIndexFiles !== false;

  const run = async (branch: string | undefined): Promise<WeakFileTarget[]> => {
    const collected: WeakFileTarget[] = [];
    let page = 1;
    let total = Number.POSITIVE_INFINITY;
    while (collected.length < total || page === 1) {
      const params = new URLSearchParams({
        component: config.projectKey,
        qualifiers: 'FIL',
        metricKeys: 'coverage,branch_coverage,cognitive_complexity,ncloc',
        p: String(page),
        ps: String(pageSize),
      });
      if (branch !== undefined) {
        params.set('branch', branch);
      }
      const payload = await getJson(config, '/api/measures/component_tree', params);
      const parsed = parseComponentTreePage(payload);
      total = parsed.pagingTotal ?? parsed.total;
      if (parsed.components.length === 0) {
        break;
      }
      for (const component of parsed.components) {
        if (!isRecord(component)) {
          continue;
        }
        const target = toWeakFileTarget(component);
        if (target !== undefined && isEligibleSourcePath(target.path, excludeIndexFiles)) {
          collected.push(target);
        }
      }
      if (parsed.components.length < pageSize) {
        break;
      }
      page += 1;
    }
    return collected;
  };

  const { value } = await withBranchFallback(options.branch, true, run);
  const sorted = [...value].sort(compareWeakFiles);
  return options.limit !== undefined ? sorted.slice(0, Math.max(0, options.limit)) : sorted;
}

export interface FetchOpenIssuesOptions {
  branch?: string;
  pageSize?: number;
  maxPages?: number;
}

export interface OpenIssuesResult {
  total: number;
  issues: SonarIssue[];
  branchFallbackUsed: boolean;
}

function toSonarIssue(raw: unknown): SonarIssue | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const key = asString(raw['key']);
  const rule = asString(raw['rule']);
  const severity = asString(raw['severity']);
  const component = asString(raw['component']);
  const message = asString(raw['message']);
  if (
    key === undefined ||
    rule === undefined ||
    severity === undefined ||
    component === undefined ||
    message === undefined
  ) {
    return undefined;
  }
  const issue: SonarIssue = { key, rule, severity, component, message };
  const type = asString(raw['type']);
  if (type !== undefined) {
    issue.type = type;
  }
  const line = asNumber(raw['line']);
  if (line !== undefined) {
    issue.line = line;
  }
  const status = asString(raw['status']);
  if (status !== undefined) {
    issue.status = status;
  }
  return issue;
}

export async function fetchOpenIssues(
  config: SonarConfig,
  options: FetchOpenIssuesOptions = {},
): Promise<OpenIssuesResult> {
  const pageSize = Math.max(1, options.pageSize ?? 100);
  const maxPages = options.maxPages ?? Number.POSITIVE_INFINITY;

  const run = async (branch: string | undefined): Promise<OpenIssuesResult> => {
    const issues: SonarIssue[] = [];
    let total = 0;
    let page = 1;
    while (page <= maxPages) {
      const params = new URLSearchParams({
        componentKeys: config.projectKey,
        resolved: 'false',
        p: String(page),
        ps: String(pageSize),
      });
      if (branch !== undefined) {
        params.set('branch', branch);
      }
      const payload = await getJson(config, '/api/issues/search', params);
      if (!isRecord(payload)) {
        break;
      }
      const rawIssues = Array.isArray(payload['issues']) ? payload['issues'] : [];
      const paging = isRecord(payload['paging']) ? payload['paging'] : undefined;
      total = asNumber(payload['total']) ?? asNumber(paging?.['total']) ?? rawIssues.length;
      for (const raw of rawIssues) {
        const issue = toSonarIssue(raw);
        if (issue !== undefined) {
          issues.push(issue);
        }
      }
      if (rawIssues.length < pageSize || issues.length >= total) {
        break;
      }
      page += 1;
    }
    return { total, issues, branchFallbackUsed: false };
  };

  const { value, fallbackUsed } = await withBranchFallback(options.branch, true, run);
  return { ...value, branchFallbackUsed: fallbackUsed };
}

function parseCondition(raw: unknown): QualityGateCondition | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const status = asString(raw['status']);
  const metricKey = asString(raw['metricKey']);
  if (status === undefined || metricKey === undefined) {
    return undefined;
  }
  const condition: QualityGateCondition = { status, metricKey };
  const comparator = asString(raw['comparator']);
  if (comparator !== undefined) {
    condition.comparator = comparator;
  }
  const errorThreshold = asString(raw['errorThreshold']);
  if (errorThreshold !== undefined) {
    condition.errorThreshold = errorThreshold;
  }
  const actualValue = asString(raw['actualValue']);
  if (actualValue !== undefined) {
    condition.actualValue = actualValue;
  }
  return condition;
}

function parseGateStatus(raw: unknown): QualityGateStatus {
  if (raw === 'OK' || raw === 'WARN' || raw === 'ERROR' || raw === 'NONE') {
    return raw;
  }
  return 'NONE';
}

export interface FetchQualityGateOptions {
  branch?: string;
  allowBranchFallback?: boolean;
}

export async function fetchQualityGateStatus(
  config: SonarConfig,
  options: FetchQualityGateOptions = {},
): Promise<QualityGateStatusResult> {
  const allowFallback = options.allowBranchFallback !== false;

  const run = async (branch: string | undefined): Promise<QualityGateStatusResult> => {
    const params = new URLSearchParams({ projectKey: config.projectKey });
    if (branch !== undefined) {
      params.set('branch', branch);
    }
    const payload = await getJson(config, '/api/qualitygates/project_status', params);
    const projectStatus = isRecord(payload) && isRecord(payload['projectStatus'])
      ? payload['projectStatus']
      : {};
    const rawConditions = Array.isArray(projectStatus['conditions'])
      ? projectStatus['conditions']
      : [];
    const conditions: QualityGateCondition[] = [];
    for (const raw of rawConditions) {
      const condition = parseCondition(raw);
      if (condition !== undefined) {
        conditions.push(condition);
      }
    }
    return {
      status: parseGateStatus(projectStatus['status']),
      conditions,
      branchFallbackUsed: false,
    };
  };

  const { value, fallbackUsed } = await withBranchFallback(
    options.branch,
    allowFallback,
    run,
  );
  return { ...value, branchFallbackUsed: fallbackUsed };
}

export interface VerifyQualityGateOptions {
  branch?: string;
  baselineOpenIssues?: number;
  maxOpenIssues?: number;
}

export async function verifySonarQualityGate(
  config: SonarConfig,
  options: VerifyQualityGateOptions = {},
): Promise<QualityGateVerificationResult> {
  const [gateStatus, openIssues] = await Promise.all([
    fetchQualityGateStatus(config, options.branch !== undefined ? { branch: options.branch } : {}),
    fetchOpenIssues(config, options.branch !== undefined ? { branch: options.branch } : {}),
  ]);
  const openIssuesCount = openIssues.total > 0 ? openIssues.total : openIssues.issues.length;
  const blockingReasons: string[] = [];

  if (gateStatus.status !== 'OK') {
    blockingReasons.push(`Quality gate status is ${gateStatus.status}, expected OK.`);
  }
  if (
    options.baselineOpenIssues !== undefined &&
    openIssuesCount > options.baselineOpenIssues
  ) {
    blockingReasons.push(
      `Open issues increased from baseline ${String(options.baselineOpenIssues)} to ${String(openIssuesCount)}.`,
    );
  }
  if (options.maxOpenIssues !== undefined && openIssuesCount > options.maxOpenIssues) {
    blockingReasons.push(
      `Open issues ${String(openIssuesCount)} exceed max allowed ${String(options.maxOpenIssues)}.`,
    );
  }

  return {
    passed: blockingReasons.length === 0,
    gateStatus,
    openIssuesCount,
    issues: openIssues.issues,
    blockingReasons,
  };
}
