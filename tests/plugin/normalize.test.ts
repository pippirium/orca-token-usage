import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeGraphReport, normalizeModelProjection } from '../../src/adapters/tokscale/normalize'
import { readFileSync } from 'node:fs'

const context = { hostKey: 'h', runId: 'r', reportingTimezone: 'UTC', now: '2025-01-03T00:00:00Z' }
const fixture = (name: string) => JSON.parse(readFileSync(`fixtures/tokscale/${name}`, 'utf8'))

test('normalizes the fixed Tokscale v4.23.1 graph fixture without losing exact token buckets', () => {
  const result = normalizeGraphReport(fixture('graph.json'), context)
  assert.deepEqual(result.errors, [])
  assert.equal(result.values.length, 1)
  const row = result.values[0]
  assert.equal(row.day, '2025-01-02')
  assert.equal(row.client, 'claude')
  assert.equal(row.provider, 'anthropic')
  assert.equal(row.modelId, 'claude-sonnet-4')
  assert.equal(row.input, '100')
  assert.equal(row.output, '20')
  assert.equal(row.cacheRead, '10')
  assert.equal(row.cacheWrite, '5')
  assert.equal(row.reasoning, '2')
  assert.equal(row.total, '137')
  assert.equal(row.estimatedUsd, '1.25')
  assert.equal(row.priceStatus, 'known')
  assert.equal(row.coverage, 'partial')
})

test('normalizes session and workspace projections as independent rows with computed exact totals', () => {
  const sessions = normalizeModelProjection(fixture('sessions.json'), context, 'session')
  const workspace = normalizeModelProjection(fixture('workspace.json'), context, 'workspace')
  assert.deepEqual(sessions.errors, [])
  assert.deepEqual(workspace.errors, [])
  assert.equal(workspace.warnings.length, 1)
  assert.match(workspace.warnings[0], /lacks workspaceKey/)
  assert.equal(sessions.values[0].sessionKey, 'session-1')
  assert.equal(sessions.values[0].total, '137')
  assert.equal(sessions.values[0].groupBy, 'client,session,model')
  assert.equal(workspace.values[0].workspaceKey, '/tmp/example-worktree')
  assert.equal(workspace.values[0].workspaceLabel, 'example-worktree')
  assert.equal(workspace.values[0].total, '137')
})

test('preserves integer literals beyond IEEE-754 safe range as exact decimal strings', () => {
  const report = fixture('graph.json')
  report.contributions[0].clients[0].tokens.input = '9007199254740993'
  report.contributions[0].clients[0].tokens.output = 0
  report.contributions[0].clients[0].tokens.cacheRead = 0
  report.contributions[0].clients[0].tokens.cacheWrite = 0
  report.contributions[0].clients[0].tokens.reasoning = 0
  const result = normalizeGraphReport(report, context)
  assert.equal(result.values[0].input, '9007199254740993')
  assert.equal(result.values[0].total, '9007199254740993')
})

test('rejects malformed days, missing clients and missing token totals without coercion', () => {
  const bad = { contributions: [
    { date: '2025-02-30', clients: [] },
    { date: '2025-01-02', clients: [{ modelId: 'x', tokens: { input: 1 } }] },
    { date: '2025-01-03', clients: [{ client: 'claude', tokens: { input: 1 } }] }
  ] }
  const result = normalizeGraphReport(bad, context)
  assert.equal(result.values.length, 0)
  assert.equal(result.errors.length, 3)
  assert.match(result.errors.join('\n'), /invalid date/)
  assert.match(result.errors.join('\n'), /has no client/)
  assert.match(result.errors.join('\n'), /no total token count/)
})

test('warns rather than silently accepting a bucket sum inconsistent with total', () => {
  const report = fixture('graph.json')
  report.contributions[0].clients[0].tokens.input = 99
  // Force an explicit inconsistent total through the camelCase alias path.
  report.contributions[0].clients[0].tokens.total = 137
  const result = normalizeGraphReport(report, context)
  assert.equal(result.values.length, 1)
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /does not equal/)
})

test('rejects negative counts instead of treating them as corrections', () => {
  const report = fixture('graph.json')
  report.contributions[0].clients[0].tokens.input = -1
  report.contributions[0].clients[0].tokens.output = 0
  report.contributions[0].clients[0].tokens.cacheRead = 0
  report.contributions[0].clients[0].tokens.cacheWrite = 0
  report.contributions[0].clients[0].tokens.reasoning = 0
  const result = normalizeGraphReport(report, context)
  assert.equal(result.values.length, 0)
  assert.match(result.errors.join('\n'), /no total token count/)
})

test('projection validation rejects missing entries array and rows without computable totals', () => {
  assert.match(normalizeModelProjection({}, context, 'session').errors.join('\n'), /entries array/)
  const result = normalizeModelProjection({ entries: [{ client: 'claude', input: -1 }] }, context, 'session')
  assert.equal(result.values.length, 0)
  assert.match(result.errors.join('\n'), /no total token count/)
})


test('fixed fixtures use the observed v4.23.1 camelCase graph keys and real projection metadata shape', () => {
  const graph = fixture('graph.json')
  const clientTokens = graph.contributions[0].clients[0].tokens
  assert.ok('cacheRead' in clientTokens)
  assert.ok('cacheWrite' in clientTokens)
  assert.equal('cache_read' in clientTokens, false)
  assert.equal('cache_write' in clientTokens, false)
  const sessions = fixture('sessions.json')
  const workspace = fixture('workspace.json')
  assert.ok('mergedClients' in sessions.entries[0])
  assert.ok('claudeDesktopCache' in sessions)
  assert.ok('diagnostics' in workspace)
  assert.ok('cacheWrite1h' in workspace.undatedTokens)
  assert.equal(workspace.entries[1].workspaceKey, null)
  assert.equal(workspace.entries[1].workspaceLabel, 'Unknown workspace')
})
