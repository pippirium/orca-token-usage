import type {
  ClientTotal,
  Coverage,
  HeatmapDay,
  ISODate,
  ModelTotal,
  PeriodTotal,
  PriceStatus,
  RecordsSummary,
  TokenBuckets,
  UsageFact,
  UsageFilters
} from '../shared/model'
import { addBuckets, compareCount, emptyBuckets, sumAmounts, zeroBuckets } from '../shared/count'
import { addDays, daysBetween, enumerateDays, localToday, mondayOfWeek, monthStart, yearOf } from '../shared/dates'
import { modelFamily } from './models'

export function canonicalFacts(facts: readonly UsageFact[]): UsageFact[] {
  return facts.filter((fact) => fact.coverage !== 'conflict')
}

export function factMatches(fact: UsageFact, filters: UsageFilters = {}): boolean {
  if (filters.client && fact.client !== filters.client) return false
  if (filters.provider && fact.provider !== filters.provider) return false
  if (filters.model && fact.modelId !== filters.model) return false
  if (filters.family && modelFamily(fact.modelId, fact.provider) !== filters.family) return false
  return true
}

function period( facts: readonly UsageFact[], predicate: (fact: UsageFact) => boolean): PeriodTotal {
  const buckets = zeroBuckets()
  let any = false
  let unknownBucket = false
  const costs: (string | null)[] = []
  let priceStatus: PriceStatus = 'known'
  const days = new Set<string>()
  const uncertain = new Set<string>()
  for (const fact of facts) {
    if (!predicate(fact)) continue
    any = true
    days.add(fact.day)
    if (fact.coverage !== 'observed') uncertain.add(fact.day)
    const before = buckets.total
    addBuckets(buckets, fact)
    if (before !== null && buckets.total === null) unknownBucket = true
    costs.push(fact.estimatedUsd)
    if (fact.priceStatus === 'unknown') priceStatus = 'unknown'
    else if (fact.priceStatus === 'partial' && priceStatus === 'known') priceStatus = 'partial'
  }
  if (!any) {
    return { ...emptyBuckets(), costUsd: null, pricedCoverage: 'unknown', daysWithData: 0, uncertainDays: 0 }
  }
  if (unknownBucket) priceStatus = priceStatus === 'known' ? 'partial' : priceStatus
  return {
    ...buckets,
    costUsd: sumAmounts(costs),
    pricedCoverage: priceStatus,
    daysWithData: days.size,
    uncertainDays: uncertain.size
  }
}

export function periodTotals(facts: readonly UsageFact[], today = localToday(), filters: UsageFilters = {}, range: NonNullable<UsageFilters['range']> = '365d', year?: string): {
  all: PeriodTotal
  today: PeriodTotal
  week: PeriodTotal
  month: PeriodTotal
  range: PeriodTotal
} {
  const usable = canonicalFacts(facts).filter((fact) => factMatches(fact, filters))
  const weekStart = mondayOfWeek(today)
  const monthStartDay = monthStart(today)
  const inRange = rangePredicate(range, today, year)
  return {
    all: period(usable, () => true),
    today: period(usable, (fact) => fact.day === today),
    week: period(usable, (fact) => fact.day >= weekStart && fact.day <= today),
    month: period(usable, (fact) => fact.day >= monthStartDay && fact.day <= today),
    range: period(usable, inRange)
  }
}

export function rangePredicate(range: NonNullable<UsageFilters['range']>, today: ISODate, year?: string): (fact: UsageFact) => boolean {
  if (range === 'all') return () => true
  if (range === 'year') {
    const selected = year ?? yearOf(today)
    return (fact) => yearOf(fact.day) === selected
  }
  const length = range === '30d' ? 30 : range === '90d' ? 90 : 365
  const start = addDays(today, -(length - 1))
  return (fact) => fact.day >= start && fact.day <= today
}

export function modelTotals(facts: readonly UsageFact[], filters: UsageFilters = {}): ModelTotal[] {
  const groups = new Map<string, ModelTotal & { sortTotal: string }>()
  for (const fact of canonicalFacts(facts)) {
    if (!factMatches(fact, filters)) continue
    const family = modelFamily(fact.modelId, fact.provider)
    const key = [fact.client, fact.provider, family, fact.modelId].map((part) => part ?? '').join('\u001f')
    let group = groups.get(key)
    if (!group) {
      group = {
        ...zeroBuckets(),
        client: fact.client,
        provider: fact.provider,
        family,
        modelId: fact.modelId,
        costUsd: null,
        messages: 0,
        coverage: fact.coverage,
        sortTotal: '0'
      }
      groups.set(key, group)
    }
    addBuckets(group, fact)
    group.costUsd = sumAmounts([group.costUsd, fact.estimatedUsd])
    group.messages += fact.messages ?? 0
    if (fact.coverage !== 'observed') group.coverage = fact.coverage === 'archived' ? 'archived' : 'partial'
  }
  return [...groups.values()].sort((a, b) => {
    const cmp = compareCount(b.total ?? '0', a.total ?? '0')
    return cmp !== 0 ? cmp : `${a.family}/${a.modelId}`.localeCompare(`${b.family}/${b.modelId}`)
  })
}

export function clientTotals(facts: readonly UsageFact[], filters: UsageFilters = {}): ClientTotal[] {
  const groups = new Map<string, ClientTotal>()
  for (const fact of canonicalFacts(facts)) {
    if (!factMatches(fact, filters)) continue
    let group = groups.get(fact.client)
    if (!group) {
      group = { ...zeroBuckets(), client: fact.client, costUsd: null, messages: 0 }
      groups.set(fact.client, group)
    }
    addBuckets(group, fact)
    group.costUsd = sumAmounts([group.costUsd, fact.estimatedUsd])
    group.messages += fact.messages ?? 0
  }
  return [...groups.values()].sort((a, b) => compareCount(b.total ?? '0', a.total ?? '0') || a.client.localeCompare(b.client))
}

export function recordSummary(facts: readonly UsageFact[], today = localToday()): RecordsSummary {
  const byDay = new Map<ISODate, bigint>()
  const uncertain = new Set<ISODate>()
  for (const fact of canonicalFacts(facts)) {
    if (fact.total !== null) byDay.set(fact.day, (byDay.get(fact.day) ?? 0n) + BigInt(fact.total))
    if (fact.coverage !== 'observed') uncertain.add(fact.day)
  }
  const days = [...byDay.keys()].sort()
  const active = new Set(days.filter((day) => (byDay.get(day) ?? 0n) > 0n))
  let longest = 0
  let run = 0
  let previous: ISODate | null = null
  let longestCertain = true
  let runCertain = true
  for (const day of days) {
    if ((byDay.get(day) ?? 0n) <= 0n) {
      run = 0
      runCertain = true
      previous = null
      continue
    }
    if (previous && daysBetween(previous, day) === 1) {
      run += 1
      runCertain = runCertain && !uncertain.has(day)
    } else {
      run = 1
      runCertain = !uncertain.has(day)
    }
    if (run > longest) {
      longest = run
      longestCertain = runCertain
    } else if (run === longest) {
      longestCertain = longestCertain && runCertain
    }
    previous = day
  }
  let current = 0
  let cursor = today
  let currentCertain = true
  while (active.has(cursor)) {
    current += 1
    if (uncertain.has(cursor)) currentCertain = false
    cursor = addDays(cursor, -1)
  }
  let maxDay: RecordsSummary['maxDay'] = null
  for (const [day, total] of byDay) {
    if (!maxDay || total > BigInt(maxDay.total)) maxDay = { date: day, total: total.toString() }
  }
  const measured = days.length
  const sum = [...byDay.values()].reduce((a, b) => a + b, 0n)
  return {
    currentStreakDays: current,
    currentStreakCertain: currentCertain,
    longestStreakDays: longest,
    longestStreakCertain: longestCertain,
    maxDay,
    activeDays: active.size,
    measuredDays: measured,
    averagePerMeasuredDay: measured ? (sum / BigInt(measured)).toString() : '0',
    averagePerActiveDay: active.size ? (sum / BigInt(active.size)).toString() : '0'
  }
}

export function buildHeatmap(
  facts: readonly UsageFact[],
  today = localToday(),
  range: NonNullable<UsageFilters['range']> = '365d',
  year?: string
): HeatmapDay[] {
  let start: ISODate
  let end: ISODate
  if (range === 'year') {
    const y = year ?? yearOf(today)
    start = `${y}-01-01`
    end = `${y}-12-31`
  } else if (range === 'all') {
    const observed = facts.map((fact) => fact.day).sort()
    start = observed[0] ?? today
    end = today
  } else {
    const length = range === '30d' ? 30 : range === '90d' ? 90 : 365
    start = addDays(today, -(length - 1))
    end = today
  }
  const byDay = new Map<ISODate, { total: bigint; conflict: boolean; dominant: Map<string, bigint> }>()
  const positiveTotals: bigint[] = []
  for (const fact of facts) {
    if (fact.day < start || fact.day > end || fact.total === null) continue
    let row = byDay.get(fact.day)
    if (!row) {
      row = { total: 0n, conflict: false, dominant: new Map() }
      byDay.set(fact.day, row)
    }
    if (fact.coverage === 'conflict') {
      row.conflict = true
      continue
    }
    row.total += BigInt(fact.total)
    const family = modelFamily(fact.modelId, fact.provider)
    row.dominant.set(family, (row.dominant.get(family) ?? 0n) + BigInt(fact.total))
  }
  for (const row of byDay.values()) {
    if (!row.conflict && row.total > 0n) positiveTotals.push(row.total)
  }
  positiveTotals.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const q1 = nearestRank(positiveTotals, 0.25)
  const q2 = nearestRank(positiveTotals, 0.5)
  const q3 = nearestRank(positiveTotals, 0.75)
  return enumerateDays(start, end).map((date) => {
    if (date > today) return { date, total: null, level: 0, state: 'future' as const, dominantFamily: null }
    const row = byDay.get(date)
    if (!row) return { date, total: null, level: 0, state: 'unknown' as const, dominantFamily: null }
    if (row.conflict) return { date, total: row.total.toString(), level: 4, state: 'conflict' as const, dominantFamily: dominantFamily(row.dominant) }
    if (row.total === 0n) return { date, total: '0', level: 0, state: 'zero' as const, dominantFamily: null }
    const level = row.total <= q1 ? 1 : row.total <= q2 ? 2 : row.total <= q3 ? 3 : 4
    return {
      date,
      total: row.total.toString(),
      level: level as 1 | 2 | 3 | 4,
      state: 'positive' as const,
      dominantFamily: dominantFamily(row.dominant)
    }
  })
}

function nearestRank(sortedPositive: readonly bigint[], fraction: number): bigint {
  if (sortedPositive.length === 0) return 0n
  const index = Math.max(0, Math.ceil(sortedPositive.length * fraction) - 1)
  return sortedPositive[Math.min(index, sortedPositive.length - 1)]
}

function dominantFamily(values: Map<string, bigint>): string | null {
  let winner: string | null = null
  let amount = 0n
  for (const [family, total] of [...values.entries()].sort()) {
    if (total > amount) {
      winner = family
      amount = total
    }
  }
  return winner
}

export function combinePriceStatus(values: readonly PriceStatus[]): PriceStatus {
  if (values.length === 0 || values.every((value) => value === 'unknown')) return 'unknown'
  return values.every((value) => value === 'known') ? 'known' : 'partial'
}
