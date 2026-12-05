import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcileFacts } from '../../src/domain/reconcile'
import { canonicalFacts } from '../../src/domain/stats'
import { fact, run } from './helpers'

test('reimporting the same observation is idempotent and does not increase history', () => {
  const first = reconcileFacts([], [fact()], run).facts
  assert.equal(first.length, 1)
  const second = reconcileFacts(first, [fact()], run).facts
  assert.equal(second.length, 1)
  assert.equal(second[0].total, '137')
  assert.notEqual(second[0].coverage, 'conflict')
})

test('an aggregate increase replaces the prior observation lineage once', () => {
  const first = reconcileFacts([], [fact()], run).facts
  const increased = fact({ total: '150', input: '113', provenanceId: 'proof-b', runId: 'run-b' })
  const result = reconcileFacts(first, [increased], run)
  assert.equal(result.facts.length, 1)
  assert.equal(result.facts[0].total, '150')
  assert.equal(result.facts[0].coverage, 'partial')
  assert.equal(canonicalFacts(result.facts).length, 1)
})

test('an aggregate decrease quarantines both the old and new observations instead of choosing an exact total', () => {
  const first = reconcileFacts([], [fact()], run).facts
  const decreased = fact({ total: '100', input: '63', provenanceId: 'proof-c', runId: 'run-b' })
  const result = reconcileFacts(first, [decreased], run)
  const rows = result.facts.filter((row) => row.day === '2025-01-02')
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((row) => row.total).sort(), ['100', '137'])
  assert.ok(rows.every((row) => row.coverage === 'conflict'))
  assert.equal(canonicalFacts(rows).length, 0)
  assert.match(result.coverageIssues.map((issue) => issue.code).join('\n'), /conflict-without-stable-key/)
})

test('conflicts remain sticky when aggregate-only output later increases again', () => {
  const first = reconcileFacts([], [fact()], run).facts
  const decreased = fact({ total: '100', input: '63', provenanceId: 'proof-c', runId: 'run-b' })
  const conflicted = reconcileFacts(first, [decreased], run).facts
  const increasedAgain = fact({ total: '160', input: '123', provenanceId: 'proof-d', runId: 'run-c' })
  const result = reconcileFacts(conflicted, [increasedAgain], run)
  assert.equal(result.facts.length, 3)
  assert.ok(result.facts.every((row) => row.coverage === 'conflict'))
  assert.equal(canonicalFacts(result.facts).length, 0)
})

test('a row missing outside the observed day/client is archived rather than deleted', () => {
  const old = fact({ day: '2025-01-01', provenanceId: 'proof-old' })
  const current = fact({ day: '2025-01-02', provenanceId: 'proof-new' })
  const first = reconcileFacts([], [old], run).facts
  const result = reconcileFacts(first, [current], run)
  const archived = result.facts.find((row) => row.day === '2025-01-01')
  assert.equal(archived?.coverage, 'archived')
  assert.equal(archived?.total, '137')
})

test('a row disappearing while its day/client remains observed is quarantined as an overlap conflict', () => {
  const a = fact({ modelId: 'model-a', provenanceId: 'proof-a' })
  const b = fact({ modelId: 'model-b', provenanceId: 'proof-b' })
  const first = reconcileFacts([], [a, b], run).facts
  const result = reconcileFacts(first, [b], run)
  const missing = result.facts.find((row) => row.modelId === 'model-a')
  assert.equal(missing?.coverage, 'conflict')
  assert.match(result.coverageIssues.map((issue) => issue.code).join('\n'), /overlapping-removal-without-stable-key/)
})

test('timezone changes are never silently re-bucketed into the old day lineage', () => {
  const first = reconcileFacts([], [fact()], run).facts
  const changed = fact({ reportingTimezone: 'Asia/Tokyo', provenanceId: 'proof-tz', runId: 'run-tz' })
  const result = reconcileFacts(first, [changed], run)
  assert.equal(result.facts.length, 2)
  assert.ok(result.facts.every((row) => row.coverage === 'conflict'))
  assert.match(result.coverageIssues.map((issue) => issue.message).join('\n'), /timezone changed/)
})

test('duplicate aggregate keys in one report are quarantined rather than overwritten', () => {
  const a = fact({ provenanceId: 'proof-a' })
  const b = fact({ total: '200', input: '163', provenanceId: 'proof-b' })
  const result = reconcileFacts([], [a, b], run)
  assert.equal(result.facts.length, 2)
  assert.ok(result.facts.every((row) => row.coverage === 'conflict'))
  assert.equal(canonicalFacts(result.facts).length, 0)
})

test('every nonempty report carries the upstream granularity limitation as explicit coverage metadata', () => {
  const result = reconcileFacts([], [fact()], run)
  assert.ok(result.coverageIssues.some((issue) => issue.code === 'upstream-granularity-unproven'))
})
