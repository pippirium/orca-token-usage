import type { ProjectionEntry, PriceStatus, TokenBuckets, UsageFact } from '../../shared/model'
import { TOKEN_USAGE_ADAPTER_VERSION } from '../../shared/model'
import { parseAmount, parseCount, zeroBuckets } from '../../shared/count'
import { validDay } from '../../shared/dates'
import { stableId } from '../../shared/hash'

export interface NormalizeContext {
  hostKey: string
  runId: string
  reportingTimezone: string
  now: string
}

export interface NormalizeResult<T> {
  values: T[]
  warnings: string[]
  errors: string[]
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function pick(record: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    if (name in record) return record[name]
  }
  return undefined
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function countField(record: Record<string, unknown>, names: readonly string[]): string | null {
  for (const name of names) {
    const parsed = parseCount(record[name])
    if (parsed !== null) return parsed
  }
  return null
}

function costField(record: Record<string, unknown>, names: readonly string[] = ['cost', 'estimatedUsd']): string | null {
  for (const name of names) {
    const parsed = parseAmount(record[name])
    if (parsed !== null) return parsed
  }
  return null
}

function breakdown(record: Record<string, unknown>, fallbackTotal: unknown): TokenBuckets {
  const source = object(pick(record, 'tokenBreakdown', 'token_breakdown', 'tokens', 'breakdown')) ?? record
  const buckets = {
    input: countField(source, ['input']),
    output: countField(source, ['output']),
    cacheRead: countField(source, ['cacheRead', 'cache_read']),
    cacheWrite: countField(source, ['cacheWrite', 'cache_write']),
    reasoning: countField(source, ['reasoning']),
    total: countField(source, ['total']) ?? parseCount(fallbackTotal)
  }
  if (buckets.total === null) {
    const parts = [buckets.input, buckets.output, buckets.cacheRead, buckets.cacheWrite, buckets.reasoning]
    if (parts.every((part) => part !== null)) {
      buckets.total = parts.reduce((sum, part) => (BigInt(sum) + BigInt(part)).toString(), '0')
    }
  }
  return buckets
}

function priceStatus(record: Record<string, unknown>, cost: string | null): PriceStatus {
  const provenance = object(pick(record, 'costProvenance', 'cost_provenance'))
  const kind = text(provenance?.kind)
  if (kind === 'providerReported' || kind === 'estimated') return 'known'
  if (kind === 'mixed') return 'partial'
  if (kind === 'unknown') return 'unknown'
  return cost === null ? 'unknown' : 'partial'
}

function compareBucketTotal(buckets: TokenBuckets): boolean {
  if (
    buckets.input === null ||
    buckets.output === null ||
    buckets.cacheRead === null ||
    buckets.cacheWrite === null ||
    buckets.reasoning === null ||
    buckets.total === null
  ) {
    return true
  }
  const sum = [buckets.input, buckets.output, buckets.cacheRead, buckets.cacheWrite, buckets.reasoning].reduce(
    (acc, part) => acc + BigInt(part),
    0n
  )
  return sum === BigInt(buckets.total)
}

/** Normalize Tokscale v4 graph JSON. The CLI uses snake_case in this projection; camelCase aliases are accepted so a future upstream correction does not silently break collection. */
export function normalizeGraphReport(input: unknown, context: NormalizeContext): NormalizeResult<UsageFact> {
  const root = object(input)
  const warnings: string[] = []
  const errors: string[] = []
  if (!root) return { values: [], warnings, errors: ['graph output is not a JSON object'] }
  const contributions = root.contributions
  if (!Array.isArray(contributions)) return { values: [], warnings, errors: ['graph output has no contributions array'] }
  const facts: UsageFact[] = []
  for (const [dayIndex, rawDay] of contributions.entries()) {
    const day = object(rawDay)
    if (!day) {
      errors.push(`contributions[${dayIndex}] is not an object`)
      continue
    }
    const date = text(day.date)
    if (!validDay(date)) {
      errors.push(`contributions[${dayIndex}] has invalid date`)
      continue
    }
    const clients = day.clients
    if (!Array.isArray(clients)) {
      errors.push(`${date} has no clients array`)
      continue
    }
    const dayBuckets = breakdown(day, object(day.totals)?.tokens)
    if (!compareBucketTotal(dayBuckets)) warnings.push(`${date} day total does not equal the sum of its token buckets`)
    for (const [clientIndex, rawClient] of clients.entries()) {
      const clientRow = object(rawClient)
      if (!clientRow) {
        errors.push(`${date} clients[${clientIndex}] is not an object`)
        continue
      }
      const client = text(clientRow.client)
      if (!client) {
        errors.push(`${date} clients[${clientIndex}] has no client`)
        continue
      }
      const provider = text(pick(clientRow, 'providerId', 'provider_id', 'provider'))
      const modelId = text(pick(clientRow, 'modelId', 'model_id', 'model'))
      const buckets = breakdown(clientRow, null)
      if (buckets.total === null) {
        errors.push(`${date} ${client}/${modelId ?? 'unknown'} has no total token count`)
        continue
      }
      if (!compareBucketTotal(buckets)) warnings.push(`${date} ${client}/${modelId ?? 'unknown'} total does not equal the sum of its token buckets`)
      const cost = costField(clientRow)
      const messagesRaw = clientRow.messages
      const provenanceId = stableId(['graph', date, client, provider, modelId, buckets.total, cost])
      facts.push({
        schemaVersion: 1,
        hostKey: context.hostKey,
        day: date,
        reportingTimezone: context.reportingTimezone,
        client,
        provider,
        modelId,
        sessionKey: null,
        workspaceKey: null,
        ...buckets,
        estimatedUsd: cost,
        priceStatus: priceStatus(clientRow, cost),
        coverage: 'partial',
        provenanceId,
        runId: context.runId,
        messages: typeof messagesRaw === 'number' && Number.isSafeInteger(messagesRaw) && messagesRaw >= 0 ? messagesRaw : null
      })
    }
  }
  return { values: facts, warnings, errors }
}

/** Normalize `models --json` projection rows. These are independent projections and must never be added to daily facts. */
export function normalizeModelProjection(input: unknown, context: NormalizeContext, projection: 'session' | 'workspace'): NormalizeResult<ProjectionEntry> {
  const root = object(input)
  const warnings: string[] = []
  const errors: string[] = []
  if (!root) return { values: [], warnings, errors: [`${projection} projection output is not a JSON object`] }
  const rows = root.entries
  if (!Array.isArray(rows)) return { values: [], warnings, errors: [`${projection} projection output has no entries array`] }
  const groupBy = text(root.groupBy) ?? (projection === 'session' ? 'client,session,model' : 'workspace,model')
  const values: ProjectionEntry[] = []
  for (const [index, raw] of rows.entries()) {
    const row = object(raw)
    if (!row) {
      errors.push(`entries[${index}] is not an object`)
      continue
    }
    const buckets = breakdown(row, null)
    if (buckets.total === null) {
      errors.push(`entries[${index}] has no total token count`)
      continue
    }
    const cost = costField(row)
    const client = text(row.client)
    const provider = text(row.provider)
    const modelId = text(pick(row, 'model', 'modelId', 'model_id'))
    const sessionKey = text(pick(row, 'sessionId', 'session_id'))
    const workspaceKey = text(pick(row, 'workspaceKey', 'workspace_key'))
    const workspaceLabel = text(pick(row, 'workspaceLabel', 'workspace_label'))
    const machine = text(row.machine)
    if (projection === 'session' && !sessionKey) warnings.push(`entries[${index}] lacks sessionId in session projection`)
    if (projection === 'workspace' && !workspaceKey) warnings.push(`entries[${index}] lacks workspaceKey in workspace projection`)
    const messagesRaw = pick(row, 'messageCount', 'messages')
    values.push({
      schemaVersion: 1,
      projection,
      groupBy,
      client,
      provider,
      modelId,
      sessionKey,
      workspaceKey,
      workspaceLabel,
      machine,
      ...buckets,
      estimatedUsd: cost,
      priceStatus: priceStatus(row, cost),
      messageCount: typeof messagesRaw === 'number' && Number.isSafeInteger(messagesRaw) && messagesRaw >= 0 ? messagesRaw : null,
      provenanceId: stableId([projection, groupBy, client, provider, modelId, sessionKey, workspaceKey, buckets.total, cost]),
      runId: context.runId
    })
  }
  return { values, warnings, errors }
}

export function emptyNormalizedTotals(): TokenBuckets {
  return zeroBuckets()
}
