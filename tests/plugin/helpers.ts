import type { OverviewResult, StoreDocument, UsageFact } from '../../src/shared/model'
import { emptyDocument } from '../../src/domain/reconcile'

export function fact(overrides: Partial<UsageFact> = {}): UsageFact {
  return {
    schemaVersion: 1,
    hostKey: 'host-test',
    day: '2025-01-02',
    reportingTimezone: 'UTC',
    client: 'claude',
    provider: 'anthropic',
    modelId: 'claude-sonnet-4',
    sessionKey: null,
    workspaceKey: null,
    input: '100',
    output: '20',
    cacheRead: '10',
    cacheWrite: '5',
    reasoning: '2',
    total: '137',
    estimatedUsd: '1.25',
    priceStatus: 'known',
    coverage: 'partial',
    provenanceId: 'proof-a',
    runId: 'run-a',
    messages: 1,
    ...overrides
  }
}

export function documentWith(facts: UsageFact[] = [], revision = 1): StoreDocument {
  const document = emptyDocument('host-test', '2025-01-01T00:00:00.000Z')
  document.revision = revision
  document.facts = facts
  return document
}

export function overview(overrides: Partial<OverviewResult> = {}): OverviewResult {
  const period = {
    input: '100', output: '20', cacheRead: '10', cacheWrite: '5', reasoning: '2', total: '137',
    costUsd: '1.25', pricedCoverage: 'known' as const, daysWithData: 1, uncertainDays: 1
  }
  return {
    revision: 7,
    generatedAt: '2025-01-03T00:00:00Z',
    timezone: 'UTC',
    range: '365d',
    quality: { state: 'ready', coverage: 'partial', exactTotals: false, issueCount: 0, oldestObservedDay: '2025-01-02', messages: [] },
    totals: { all: period, today: period, week: period, month: period, range: period },
    tokenBreakdown: period,
    models: [],
    clients: [],
    records: {
      currentStreakDays: 1, currentStreakCertain: false, longestStreakDays: 1, longestStreakCertain: false,
      maxDay: { date: '2025-01-02', total: '137' }, activeDays: 1, measuredDays: 1,
      averagePerMeasuredDay: '137', averagePerActiveDay: '137'
    },
    heatmap: [],
    cost: { usd: '1.25', jpy: '187.5', fxRate: '150', fxObservedAt: '2025-01-03T00:00:00Z', priceStatus: 'known' },
    ...overrides
  }
}

export const run = {
  runId: 'run-test',
  startedAt: '2025-01-03T00:00:00Z',
  finishedAt: '2025-01-03T00:00:01Z',
  cliVersion: '4.23.1',
  adapterVersion: 'test',
  status: 'success' as const,
  timezone: 'UTC',
  sourceHash: 'hash',
  errors: [],
  warnings: []
}
