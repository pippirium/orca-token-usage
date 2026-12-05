import type {
  BackupPreview,
  ClientTotal,
  CollectionState,
  Coverage,
  DayDetailResult,
  OverviewResult,
  PluginStateResult,
  ProjectionEntry,
  StoreDocument,
  UsageFact,
  UsageFilters,
  WorkspaceResult
} from '../shared/model'
import { TOKSCALE_SUPPORTED_VERSION, TOKEN_USAGE_ADAPTER_VERSION } from '../shared/model'
import { addAmount, addBuckets, multiplyAmounts, zeroBuckets } from '../shared/count'
import { localToday } from '../shared/dates'
import { reconcileFacts } from '../domain/reconcile'
import { buildHeatmap, canonicalFacts, clientTotals, combinePriceStatus, factMatches, modelTotals, periodTotals, recordSummary } from '../domain/stats'
import type { Repository } from '../storage/fileStore'
import { exportBackup, parseBackup } from '../storage/backup'
import type { TokscaleAdapter } from '../adapters/tokscale/cli'
import { randomUUID } from 'node:crypto'

export interface KeyValueStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

export class MemoryKeyValueStore implements KeyValueStore {
  readonly values = new Map<string, unknown>()
  constructor(initial: Record<string, unknown> = {}) {
    for (const [key, value] of Object.entries(initial)) this.values.set(key, value)
  }
  async get(key: string): Promise<unknown> {
    return this.values.has(key) ? this.values.get(key) : null
  }
  async set(key: string, value: unknown): Promise<void> {
    this.values.set(key, value)
  }
}

export interface RuntimeSettings {
  refreshMinutes: number
  currency: 'USD' | 'JPY'
  colorMode: 'green' | 'model'
  workspaceScope: 'worktree' | 'repository'
  language: 'auto' | 'en' | 'ja'
  statusMetric: 'today' | 'week' | 'month' | 'all' | 'cost'
  showStatusBar: boolean
  cliPath: string
}

export const defaultSettings: RuntimeSettings = {
  refreshMinutes: 5,
  currency: 'USD',
  colorMode: 'green',
  workspaceScope: 'worktree',
  language: 'auto',
  statusMetric: 'today',
  showStatusBar: true,
  cliPath: ''
}

export interface WorkspaceDescriptor {
  id: string
  name: string
  path: string
  branch: string | null
  hostId: string | null
  kind: string
}

export interface UsageServiceOptions {
  repository: Repository
  adapter: TokscaleAdapter
  kv: KeyValueStore
  settings?: Partial<RuntimeSettings>
  workspaces?: () => Promise<WorkspaceDescriptor[]>
  now?: () => Date
}

export class UsageService {
  private collecting: Promise<PluginStateResult> | null = null

  constructor(readonly options: UsageServiceOptions) {}

  settings(): RuntimeSettings {
    return { ...defaultSettings, ...this.options.settings }
  }

  private now(): Date {
    return this.options.now?.() ?? new Date()
  }

  async collectionConsented(): Promise<boolean> {
    return (await this.options.kv.get('collectionConsented')) === true
  }

  async enableCollection(): Promise<PluginStateResult> {
    await this.options.kv.set('collectionConsented', true)
    await this.options.kv.set('lastError', null)
    return this.state()
  }

  async disableCollection(): Promise<PluginStateResult> {
    await this.options.kv.set('collectionConsented', false)
    return this.state()
  }

  async state(): Promise<PluginStateResult> {
    const document = await this.options.repository.read()
    const consented = await this.collectionConsented()
    // Consent is the execution boundary: even a read-only CLI version probe must
    // not run before the user enables local collection.
    const detection = consented ? await this.options.adapter.detect() : null
    const lastError = asString(await this.options.kv.get('lastError'))
    let state = deriveState(document, detection?.status ?? 'notFound', consented, this.collecting !== null, lastError)
    const lastSuccessAt = [...document.runs].reverse().find((run) => run.status === 'success' || run.status === 'partial')?.finishedAt ?? null
    if ((state === 'ready' || state === 'partial') && lastSuccessAt) {
      const ageMs = this.now().getTime() - Date.parse(lastSuccessAt)
      if (Number.isFinite(ageMs) && ageMs > this.settings().refreshMinutes * 2 * 60_000) state = 'stale'
    }
    return {
      revision: document.revision,
      state,
      collectionConsented: consented,
      cli: {
        status: detection ? (detection.status === 'found' ? (detection.path?.startsWith('fixture:') ? 'pluginManaged' : 'found') : detection.status) : 'unknown',
        version: detection?.version ?? null,
        path: detection?.path ?? null,
        supportedVersion: TOKSCALE_SUPPORTED_VERSION,
        installSource: `npm tokscale@${TOKSCALE_SUPPORTED_VERSION}`
      },
      lastSuccessAt,
      lastError,
      dataPath: this.options.repository.pathDescription(),
      scheduler: { running: consented, refreshMinutes: this.settings().refreshMinutes },
      capabilities: [],
      limitations: [
        'Tokscale v4.23.1 day/model and session/workspace projections do not share stable event keys; overlap reconciliation is conservative and exact indefinite-history reconstruction remains approval-gated P0 work.',
        'Orca 1.4.281 components panels have no public custom-color/SVG heatmap surface or API to focus a specific sidebar panel.',
        'Windows/Linux install and CLI execution paths are implemented behind the adapter but not machine-validated in this macOS development environment.'
      ]
    }
  }

  async fxQuote(): Promise<{ rate: string; observedAt: string | null } | null> {
    const value = await this.options.kv.get('fxQuote')
    if (value === null || typeof value !== 'object') return null
    const row = value as { rate?: unknown; observedAt?: unknown }
    if (typeof row.rate !== 'string' || !/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(row.rate)) return null
    return { rate: row.rate, observedAt: typeof row.observedAt === 'string' ? row.observedAt : null }
  }

  async refresh(reason = 'manual'): Promise<PluginStateResult> {
    if (!(await this.collectionConsented())) {
      const error = new Error('local collection has not been enabled')
      ;(error as Error & { code?: string }).code = 'approval_required'
      throw error
    }
    if (this.collecting) return this.collecting
    this.collecting = this.refreshExclusive(reason).finally(() => {
      this.collecting = null
    })
    return this.collecting
  }

  private async refreshExclusive(reason: string): Promise<PluginStateResult> {
    const started = this.now()
    const runId = randomUUID()
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'
      const context = {
        hostKey: (await this.options.repository.read()).hostKey,
        runId,
        reportingTimezone: timezone,
        now: started.toISOString()
      }
      const reports = await this.options.adapter.collect(context)
      const finished = this.now().toISOString()
      const run = {
        runId,
        startedAt: started.toISOString(),
        finishedAt: finished,
        cliVersion: reports.cliVersion,
        adapterVersion: TOKEN_USAGE_ADAPTER_VERSION,
        status: reports.warnings.length > 0 ? ('partial' as const) : ('success' as const),
        timezone,
        sourceHash: reports.sourceHash,
        errors: [],
        warnings: reports.warnings
      }
      await this.options.repository.transact((document) => {
        const reconciled = reconcileFacts(document.facts, reports.facts, run)
        document.facts = reconciled.facts
        document.projections = reports.projections
        document.coverageIssues = reconciled.coverageIssues
        document.runs = [...document.runs.slice(-99), run]
        document.revision += 1
        return document
      })
      await this.options.kv.set('lastError', null)
      return this.state()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const finished = this.now().toISOString()
      await this.options.repository.transact((document) => {
        document.runs = [
          ...document.runs.slice(-99),
          {
            runId,
            startedAt: started.toISOString(),
            finishedAt: finished,
            cliVersion: null,
            adapterVersion: TOKEN_USAGE_ADAPTER_VERSION,
            status: 'failed' as const,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
            sourceHash: 'collection-failed',
            errors: [message],
            warnings: []
          }
        ]
        document.revision += 1
        return document
      })
      await this.options.kv.set('lastError', message)
      throw error
    }
  }

  async overview(filters: UsageFilters = {}): Promise<OverviewResult> {
    const document = await this.options.repository.read()
    const state = await this.state()
    return buildOverview(document, state.state, this.settings(), filters, this.now(), await this.fxQuote())
  }

  async day(date: string): Promise<DayDetailResult> {
    const document = await this.options.repository.read()
    const state = await this.state()
    const overview = buildOverview(document, state.state, this.settings(), {}, this.now(), await this.fxQuote())
    const facts = document.facts.filter((fact) => fact.day === date)
    return {
      revision: document.revision,
      date,
      total: periodTotals(facts, localToday(this.now())).all,
      models: modelTotals(facts),
      clients: clientTotals(facts),
      quality: overview.quality,
      facts
    }
  }

  async workspace(workspaceId?: string): Promise<WorkspaceResult> {
    const document = await this.options.repository.read()
    const settings = this.settings()
    const workspaces = this.options.workspaces ? await this.options.workspaces() : []
    const selected = workspaceId ? workspaces.find((workspace) => workspace.id === workspaceId) : workspaces[0]
    const rows = selected ? matchWorkspaceRows(document.projections, selected, settings.workspaceScope) : []
    const unknownRows = document.projections.filter((row) => row.projection === 'workspace' && (!row.workspaceKey || row.workspaceLabel === 'Unknown workspace'))
    const total = zeroBuckets() as WorkspaceResult['total']
    let cost: string | null = null
    for (const row of rows) {
      addBuckets(total, row)
      if (row.estimatedUsd !== null) cost = addAmount(cost, row.estimatedUsd)
    }
    total.costUsd = cost
    if (rows.length === 0) {
      total.input = null
      total.output = null
      total.cacheRead = null
      total.cacheWrite = null
      total.reasoning = null
      total.total = null
    }
    return {
      revision: document.revision,
      workspace: selected ?? null,
      scope: settings.workspaceScope,
      rows,
      unknownRows,
      total,
      limitation: selected && selected.hostId !== null && selected.hostId !== 'local' ? 'remote workspace attribution is unsupported in v1' : null
    }
  }

  async backupPreview(text: string): Promise<BackupPreview> {
    return parseBackup(text).preview
  }

  async backupExport(): Promise<string> {
    const document = await this.options.repository.read()
    return JSON.stringify(exportBackup(document, this.now().toISOString()), null, 2)
  }

  async backupRestore(text: string, confirm: boolean): Promise<BackupPreview> {
    if (!confirm) {
      const error = new Error('restore requires explicit confirmation')
      ;(error as Error & { code?: string }).code = 'approval_required'
      throw error
    }
    const parsed = parseBackup(text)
    if (!parsed.backup) return parsed.preview
    const current = await this.options.repository.read()
    if (parsed.backup.data.hostKey !== current.hostKey) {
      return { ...parsed.preview, valid: false, error: 'backup belongs to a different hostKey; cross-host merge is not supported' }
    }
    await this.options.repository.transact((document) => {
      const restored = structuredClone(parsed.backup!.data)
      restored.revision = document.revision + 1
      restored.hostKey = document.hostKey
      restored.updatedAt = this.now().toISOString()
      for (const key of Object.keys(document)) delete (document as unknown as Record<string, unknown>)[key]
      Object.assign(document, restored)
      return document
    })
    return parsed.preview
  }
}

function deriveState(
  document: StoreDocument,
  cliStatus: 'found' | 'notFound' | 'incompatible',
  consented: boolean,
  collecting: boolean,
  lastError: string | null
): CollectionState {
  if (!consented) return 'disabled'
  if (cliStatus === 'notFound') return 'notInstalled'
  if (cliStatus === 'incompatible') return 'incompatible'
  if (collecting) return 'collecting'
  if (lastError) return 'error'
  const latest = document.runs.at(-1)
  if (latest?.status === 'partial') return 'partial'
  if (document.revision > 0) return 'ready'
  return 'idle'
}

function buildOverview(document: StoreDocument, state: CollectionState, settings: RuntimeSettings, filters: UsageFilters, now: Date, fxQuote: { rate: string; observedAt: string | null } | null): OverviewResult {
  const today = localToday(now)
  const range = filters.range ?? '365d'
  const usable = canonicalFacts(document.facts)
  const totals = periodTotals(usable, today, filters, range, filters.year)
  const models = modelTotals(usable, filters).slice(0, 50)
  const clients = clientTotals(usable, filters)
  const coverage = worstCoverage(document.facts)
  const priceStatus = combinePriceStatus([totals.all.pricedCoverage])
  return {
    revision: document.revision,
    generatedAt: now.toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
    range,
    quality: {
      state,
      coverage,
      exactTotals: coverage === 'observed',
      issueCount: document.coverageIssues.length,
      oldestObservedDay: usable.map((fact) => fact.day).sort()[0] ?? null,
      messages: document.coverageIssues.slice(0, 5).map((issue) => issue.message)
    },
    totals,
    tokenBreakdown: totals.all,
    models,
    clients,
    records: recordSummary(usable, today),
    heatmap: buildHeatmap(usable.filter((fact) => factMatches(fact, filters)), today, range, filters.year),
    cost: {
      usd: totals.all.costUsd,
      jpy: totals.all.costUsd !== null && fxQuote ? multiplyAmounts(totals.all.costUsd, fxQuote.rate) : null,
      fxRate: fxQuote?.rate ?? null,
      fxObservedAt: fxQuote?.observedAt ?? null,
      priceStatus
    }
  }
}

function worstCoverage(facts: readonly UsageFact[]): Coverage {
  if (facts.some((fact) => fact.coverage === 'conflict')) return 'conflict'
  if (facts.some((fact) => fact.coverage === 'unknown')) return 'unknown'
  if (facts.some((fact) => fact.coverage === 'partial')) return 'partial'
  if (facts.some((fact) => fact.coverage === 'archived')) return 'archived'
  return 'observed'
}

function matchWorkspaceRows(rows: readonly ProjectionEntry[], workspace: WorkspaceDescriptor, scope: 'worktree' | 'repository'): ProjectionEntry[] {
  const wanted = normalizePath(workspace.path)
  return rows.filter((row) => {
    if (row.projection !== 'workspace') return false
    const key = normalizePath(row.workspaceKey ?? '')
    const label = (row.workspaceLabel ?? '').toLowerCase()
    if (!key) return false
    if (key === wanted) return true
    if (scope === 'repository' && (wanted.startsWith(`${key}/`) || key.startsWith(`${wanted}/`))) return true
    return label === workspace.name.toLowerCase()
  })
}

function normalizePath(value: string): string {
  let out = value.replace(/\\/g, '/').replace(/\/+$/, '')
  if (process.platform === 'win32') out = out.toLowerCase()
  return out
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}
