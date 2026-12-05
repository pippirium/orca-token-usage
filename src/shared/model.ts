export type Count = string
export type Amount = string
export type ISODate = string

export type Coverage = 'observed' | 'archived' | 'partial' | 'unknown' | 'conflict'
export type PriceStatus = 'known' | 'partial' | 'unknown'
export type CollectionState =
  | 'notInstalled'
  | 'incompatible'
  | 'idle'
  | 'collecting'
  | 'ready'
  | 'stale'
  | 'partial'
  | 'error'
  | 'disabled'

export interface TokenBuckets {
  input: Count | null
  output: Count | null
  cacheRead: Count | null
  cacheWrite: Count | null
  reasoning: Count | null
  total: Count | null
}

export interface UsageFact extends TokenBuckets {
  schemaVersion: 1
  hostKey: string
  day: ISODate
  reportingTimezone: string
  client: string
  provider: string | null
  modelId: string | null
  sessionKey: null
  workspaceKey: null
  estimatedUsd: Amount | null
  priceStatus: PriceStatus
  coverage: Coverage
  provenanceId: string
  runId: string
  messages: number | null
}

export interface ProjectionEntry extends TokenBuckets {
  schemaVersion: 1
  projection: 'session' | 'workspace'
  groupBy: string
  client: string | null
  provider: string | null
  modelId: string | null
  sessionKey: string | null
  workspaceKey: string | null
  workspaceLabel: string | null
  machine: string | null
  estimatedUsd: Amount | null
  priceStatus: PriceStatus
  messageCount: number | null
  provenanceId: string
  runId: string
}

export interface RunRecord {
  runId: string
  startedAt: string
  finishedAt: string
  cliVersion: string | null
  adapterVersion: string
  status: 'success' | 'partial' | 'failed'
  timezone: string
  sourceHash: string
  errors: string[]
  warnings: string[]
}

export interface CoverageIssue {
  code: string
  message: string
  day?: string
  client?: string
}

export interface StoreDocument {
  schemaVersion: 1
  hostKey: string
  createdAt: string
  updatedAt: string
  revision: number
  runs: RunRecord[]
  facts: UsageFact[]
  projections: ProjectionEntry[]
  coverageIssues: CoverageIssue[]
}

export interface UsageFilters {
  range?: '30d' | '90d' | '365d' | 'year' | 'all'
  year?: string
  client?: string
  provider?: string
  family?: string
  model?: string
}

export interface PeriodTotal extends TokenBuckets {
  costUsd: Amount | null
  pricedCoverage: PriceStatus
  daysWithData: number
  uncertainDays: number
}

export interface ModelTotal extends TokenBuckets {
  client: string | null
  provider: string | null
  family: string
  modelId: string | null
  costUsd: Amount | null
  messages: number
  coverage: Coverage
}

export interface ClientTotal extends TokenBuckets {
  client: string
  costUsd: Amount | null
  messages: number
}

export interface RecordsSummary {
  currentStreakDays: number
  currentStreakCertain: boolean
  longestStreakDays: number
  longestStreakCertain: boolean
  maxDay: { date: ISODate; total: Count } | null
  activeDays: number
  measuredDays: number
  averagePerMeasuredDay: Count
  averagePerActiveDay: Count
}

export interface HeatmapDay {
  date: ISODate
  total: Count | null
  level: 0 | 1 | 2 | 3 | 4
  state: 'zero' | 'positive' | 'unknown' | 'future' | 'conflict'
  dominantFamily: string | null
}

export interface OverviewResult {
  revision: number
  generatedAt: string
  timezone: string
  range: NonNullable<UsageFilters['range']>
  quality: {
    state: CollectionState
    coverage: Coverage
    exactTotals: boolean
    issueCount: number
    oldestObservedDay: string | null
    messages: string[]
  }
  totals: {
    all: PeriodTotal
    today: PeriodTotal
    week: PeriodTotal
    month: PeriodTotal
    range: PeriodTotal
  }
  tokenBreakdown: TokenBuckets
  models: ModelTotal[]
  clients: ClientTotal[]
  records: RecordsSummary
  heatmap: HeatmapDay[]
  cost: {
    usd: Amount | null
    jpy: Amount | null
    fxRate: string | null
    fxObservedAt: string | null
    priceStatus: PriceStatus
  }
}

export interface DayDetailResult {
  revision: number
  date: ISODate
  total: PeriodTotal
  models: ModelTotal[]
  clients: ClientTotal[]
  quality: OverviewResult['quality']
  facts: UsageFact[]
}

export interface WorkspaceResult {
  revision: number
  workspace: {
    id: string
    name: string
    path: string
    branch: string | null
    hostId: string | null
    kind: string
  } | null
  scope: 'worktree' | 'repository'
  rows: ProjectionEntry[]
  unknownRows: ProjectionEntry[]
  total: TokenBuckets & { costUsd: Amount | null }
  limitation: string | null
}

export interface PluginStateResult {
  revision: number
  state: CollectionState
  collectionConsented: boolean
  cli: {
    status: 'unknown' | 'notFound' | 'found' | 'incompatible' | 'pluginManaged'
    version: string | null
    path: string | null
    supportedVersion: string
    installSource: string
  }
  lastSuccessAt: string | null
  lastError: string | null
  dataPath: string
  scheduler: { running: boolean; refreshMinutes: number }
  capabilities: readonly string[]
  limitations: string[]
}

export interface BackupPreview {
  valid: boolean
  schemaVersion?: number
  createdAt?: string
  revision?: number
  factCount?: number
  projectionCount?: number
  checksum?: string
  error?: string
}

export interface BackupExport {
  manifest: {
    format: 'token-usage-backup'
    schemaVersion: 1
    createdAt: string
    hostKey: string
    revision: number
    checksum: string
  }
  data: StoreDocument
}

export const TOKEN_USAGE_ADAPTER_VERSION = 'tokscale-adapter-contract-2026-11-30.1'
export const TOKSCALE_SUPPORTED_VERSION = '4.23.1'
