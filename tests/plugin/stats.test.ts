import test from 'node:test'
import assert from 'node:assert/strict'
import { addAmount, multiplyAmounts, sumAmounts } from '../../src/shared/count'
import { buildHeatmap, clientTotals, modelTotals, periodTotals, recordSummary } from '../../src/domain/stats'
import { fact } from './helpers'

test('period totals use exact integer arithmetic and keep missing buckets unknown rather than zero', () => {
  const rows = [
    fact({ day: '2025-01-02', total: '9007199254740993', input: '9007199254740993', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0' }),
    fact({ day: '2025-01-02', client: 'codex', modelId: 'gpt-5', provider: 'openai', total: '7', input: null, output: '7', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-2' })
  ]
  const totals = periodTotals(rows, '2025-01-02')
  assert.equal(totals.all.total, '9007199254741000')
  assert.equal(totals.all.input, null)
  assert.equal(totals.today.total, '9007199254741000')
  assert.equal(totals.week.total, '9007199254741000')
  assert.equal(totals.month.total, '9007199254741000')
})

test('filters apply independently to client, provider, family and exact model identity', () => {
  const rows = [
    fact({ client: 'claude', provider: 'anthropic', modelId: 'claude-sonnet-4', total: '100' }),
    fact({ client: 'codex', provider: 'openai', modelId: 'gpt-5', total: '50', provenanceId: 'proof-2' }),
    fact({ client: 'other', provider: 'anthropic', modelId: 'claude-sonnet-4', total: '25', provenanceId: 'proof-3' })
  ]
  assert.equal(periodTotals(rows, '2025-01-02', { client: 'claude' }).all.total, '100')
  assert.equal(periodTotals(rows, '2025-01-02', { provider: 'anthropic' }).all.total, '125')
  assert.equal(periodTotals(rows, '2025-01-02', { family: 'Claude' }).all.total, '125')
  assert.equal(periodTotals(rows, '2025-01-02', { model: 'gpt-5' }).all.total, '50')
})

test('conflicting facts are excluded from canonical totals but remain visible as quality metadata', () => {
  const rows = [fact({ coverage: 'conflict' }), fact({ client: 'codex', total: '5', input: '5', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-2' })]
  const totals = periodTotals(rows, '2025-01-02')
  assert.equal(totals.all.total, '5')
  assert.equal(totals.all.uncertainDays, 1)
})

test('cost arithmetic is exact decimal arithmetic rather than binary floating point', () => {
  assert.equal(addAmount('0.1', '0.2'), '0.3')
  assert.equal(sumAmounts(['1.005', '2.004', null]), '3.009')
  assert.equal(multiplyAmounts('1.25', '150.5'), '188.125')
  assert.equal(sumAmounts([null, null]), null)
})

test('heatmap distinguishes positive, zero, unknown, future and conflict days', () => {
  const rows = [
    fact({ day: '2025-01-01', total: '0', input: '0', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0' }),
    fact({ day: '2025-01-02', total: '100' }),
    fact({ day: '2025-01-03', total: '50', input: '50', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', coverage: 'conflict', provenanceId: 'proof-c' })
  ]
  const heatmap = buildHeatmap(rows, '2025-01-04', 'year', '2025')
  assert.equal(heatmap.find((day) => day.date === '2025-01-01')?.state, 'zero')
  assert.equal(heatmap.find((day) => day.date === '2025-01-02')?.state, 'positive')
  assert.equal(heatmap.find((day) => day.date === '2025-01-03')?.state, 'conflict')
  assert.equal(heatmap.find((day) => day.date === '2025-01-04')?.state, 'unknown')
  assert.equal(heatmap.find((day) => day.date === '2025-01-05')?.state, 'future')
})

test('heatmap intensity uses positive-value quartiles and equal totals receive equal levels', () => {
  const rows = [
    fact({ day: '2025-01-01', total: '25', input: '25', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0' }),
    fact({ day: '2025-01-02', total: '25', input: '25', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-2' }),
    fact({ day: '2025-01-03', total: '50', input: '50', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-3' }),
    fact({ day: '2025-01-04', total: '100', provenanceId: 'proof-4' })
  ]
  const heatmap = buildHeatmap(rows, '2025-01-04', '30d')
  const levels = new Map(heatmap.filter((day) => day.total !== null).map((day) => [day.date, day.level]))
  assert.equal(levels.get('2025-01-01'), levels.get('2025-01-02'))
  assert.ok((levels.get('2025-01-03') ?? 0) > (levels.get('2025-01-01') ?? 0))
  assert.equal(levels.get('2025-01-04'), 4)
})

test('model and client totals sort deterministically and preserve provider/model identity', () => {
  const rows = [
    fact({ client: 'claude', provider: 'anthropic', modelId: 'claude-sonnet-4', total: '50', input: '50', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0' }),
    fact({ client: 'claude', provider: 'other', modelId: 'claude-sonnet-4', total: '100', provenanceId: 'proof-2' }),
    fact({ client: 'codex', provider: 'openai', modelId: null, total: '75', input: '75', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-3', costUsd: undefined } as never)
  ]
  const models = modelTotals(rows)
  assert.equal(models[0].provider, 'other')
  assert.equal(models[0].total, '100')
  assert.equal(models.length, 3)
  const clients = clientTotals(rows)
  assert.equal(clients[0].client, 'claude')
  assert.equal(clients[0].total, '150')
})

test('record summary reports exact max, active/measured days and separate measured/active averages', () => {
  const rows = [
    fact({ day: '2025-01-01', total: '10', input: '10', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0' }),
    fact({ day: '2025-01-02', total: '30', input: '30', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-2' }),
    fact({ day: '2025-01-04', total: '20', input: '20', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-3' })
  ]
  const records = recordSummary(rows, '2025-01-04')
  assert.equal(records.longestStreakDays, 2)
  assert.equal(records.currentStreakDays, 1)
  assert.deepEqual(records.maxDay, { date: '2025-01-02', total: '30' })
  assert.equal(records.activeDays, 3)
  assert.equal(records.measuredDays, 3)
  assert.equal(records.averagePerMeasuredDay, '20')
  assert.equal(records.averagePerActiveDay, '20')
})


test('a recorded zero-usage day breaks positive streaks instead of bridging them', () => {
  const rows = [
    fact({ day: '2025-01-01', total: '10', input: '10', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0' }),
    fact({ day: '2025-01-02', total: '0', input: '0', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-zero' }),
    fact({ day: '2025-01-03', total: '10', input: '10', output: '0', cacheRead: '0', cacheWrite: '0', reasoning: '0', provenanceId: 'proof-after' })
  ]
  const records = recordSummary(rows, '2025-01-03')
  assert.equal(records.currentStreakDays, 1)
  assert.equal(records.longestStreakDays, 1)
})
