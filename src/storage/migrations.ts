import type { StoreDocument } from '../shared/model'
import { validDay } from '../shared/dates'

const COUNT_PATTERN = /^(0|[1-9][0-9]*)$/
const AMOUNT_PATTERN = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/
const COVERAGE = new Set(['observed', 'archived', 'partial', 'unknown', 'conflict'])
const PRICE = new Set(['known', 'partial', 'unknown'])

/** v1 is the first persisted public schema. Later versions must register an explicit migration here rather than coercing data silently. */
const MIGRATIONS: Record<number, (value: unknown) => unknown> = {}

export function migrateStoreDocument(value: unknown): StoreDocument {
  if (value === null || typeof value !== 'object') throw new Error('store is not an object')
  const version = (value as { schemaVersion?: unknown }).schemaVersion
  if (version === 1) return validateStoreDocument(value)
  if (typeof version === 'number' && version in MIGRATIONS) {
    return migrateStoreDocument(MIGRATIONS[version](value))
  }
  throw new Error(`unsupported store schema version ${String(version)}; no registered migration path`)
}

export function validateStoreDocument(value: unknown): StoreDocument {
  const errors = validateStoreDocumentErrors(value)
  if (errors.length > 0) throw new Error(errors[0])
  return value as StoreDocument
}

export function validateStoreDocumentErrors(value: unknown): string[] {
  const errors: string[] = []
  const root = object(value, 'store', errors)
  if (!root) return errors
  if (root.schemaVersion !== 1) errors.push('schemaVersion must be 1')
  stringField(root, 'hostKey', errors)
  stringField(root, 'createdAt', errors)
  stringField(root, 'updatedAt', errors)
  if (!Number.isSafeInteger(root.revision) || (root.revision as number) < 0) errors.push('revision must be a non-negative integer')
  const runs = arrayField(root, 'runs', errors)
  const facts = arrayField(root, 'facts', errors)
  const projections = arrayField(root, 'projections', errors)
  const issues = arrayField(root, 'coverageIssues', errors)
  runs?.forEach((run, index) => validateRun(run, index, errors))
  facts?.forEach((fact, index) => validateFact(fact, index, errors))
  projections?.forEach((projection, index) => validateProjection(projection, index, errors))
  issues?.forEach((issue, index) => {
    const row = object(issue, `coverageIssues[${index}]`, errors)
    if (!row) return
    stringField(row, 'code', errors, `coverageIssues[${index}]`)
    stringField(row, 'message', errors, `coverageIssues[${index}]`)
  })
  return errors
}

function validateRun(value: unknown, index: number, errors: string[]): void {
  const label = `runs[${index}]`
  const row = object(value, label, errors)
  if (!row) return
  for (const key of ['runId', 'startedAt', 'finishedAt', 'adapterVersion', 'timezone', 'sourceHash']) stringField(row, key, errors, label)
  nullableString(row, 'cliVersion', errors, label)
  if (!['success', 'partial', 'failed'].includes(String(row.status))) errors.push(`${label}.status is invalid`)
  stringArray(row.errors, `${label}.errors`, errors)
  stringArray(row.warnings, `${label}.warnings`, errors)
}

function validateFact(value: unknown, index: number, errors: string[]): void {
  const label = `facts[${index}]`
  const row = object(value, label, errors)
  if (!row) return
  if (row.schemaVersion !== 1) errors.push(`${label}.schemaVersion must be 1`)
  for (const key of ['hostKey', 'reportingTimezone', 'client', 'provenanceId', 'runId']) stringField(row, key, errors, label)
  if (!validDay(row.day)) errors.push(`${label}.day is not a valid YYYY-MM-DD date`)
  nullableString(row, 'provider', errors, label)
  nullableString(row, 'modelId', errors, label)
  if (row.sessionKey !== null) errors.push(`${label}.sessionKey must be null in the day projection`)
  if (row.workspaceKey !== null) errors.push(`${label}.workspaceKey must be null in the day projection`)
  validateBuckets(row, label, errors)
  nullableAmount(row, 'estimatedUsd', errors, label)
  if (!PRICE.has(String(row.priceStatus))) errors.push(`${label}.priceStatus is invalid`)
  if (!COVERAGE.has(String(row.coverage))) errors.push(`${label}.coverage is invalid`)
  nullableInteger(row, 'messages', errors, label)
}

function validateProjection(value: unknown, index: number, errors: string[]): void {
  const label = `projections[${index}]`
  const row = object(value, label, errors)
  if (!row) return
  if (row.schemaVersion !== 1) errors.push(`${label}.schemaVersion must be 1`)
  if (!['session', 'workspace'].includes(String(row.projection))) errors.push(`${label}.projection is invalid`)
  for (const key of ['groupBy', 'provenanceId', 'runId']) stringField(row, key, errors, label)
  for (const key of ['client', 'provider', 'modelId', 'sessionKey', 'workspaceKey', 'workspaceLabel', 'machine']) nullableString(row, key, errors, label)
  validateBuckets(row, label, errors)
  nullableAmount(row, 'estimatedUsd', errors, label)
  if (!PRICE.has(String(row.priceStatus))) errors.push(`${label}.priceStatus is invalid`)
  nullableInteger(row, 'messageCount', errors, label)
}

function validateBuckets(row: Record<string, unknown>, label: string, errors: string[]): void {
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'total']) {
    const value = row[key]
    if (value !== null && (typeof value !== 'string' || !COUNT_PATTERN.test(value))) errors.push(`${label}.${key} must be a non-negative decimal integer string or null`)
  }
}

function object(value: unknown, label: string, errors: string[]): Record<string, unknown> | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  errors.push(`${label} is not an object`)
  return null
}

function arrayField(row: Record<string, unknown>, key: string, errors: string[]): unknown[] | undefined {
  const value = row[key]
  if (Array.isArray(value)) return value
  errors.push(`store.${key} must be an array`)
  return undefined
}

function stringField(row: Record<string, unknown>, key: string, errors: string[], label = 'store'): void {
  if (typeof row[key] !== 'string' || (row[key] as string).length === 0) errors.push(`${label}.${key} must be a non-empty string`)
}

function nullableString(row: Record<string, unknown>, key: string, errors: string[], label: string): void {
  if (row[key] !== null && typeof row[key] !== 'string') errors.push(`${label}.${key} must be a string or null`)
}

function nullableInteger(row: Record<string, unknown>, key: string, errors: string[], label: string): void {
  const value = row[key]
  if (value !== null && (!Number.isSafeInteger(value) || (value as number) < 0)) errors.push(`${label}.${key} must be a non-negative integer or null`)
}

function nullableAmount(row: Record<string, unknown>, key: string, errors: string[], label: string): void {
  const value = row[key]
  if (value !== null && (typeof value !== 'string' || !AMOUNT_PATTERN.test(value))) errors.push(`${label}.${key} must be a non-negative decimal string or null`)
}

function stringArray(value: unknown, label: string, errors: string[]): void {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) errors.push(`${label} must be an array of strings`)
}
