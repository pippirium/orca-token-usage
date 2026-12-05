import type { CoverageIssue, RunRecord, StoreDocument, UsageFact } from '../shared/model'
import { compareCount } from '../shared/count'

export interface ReconcileResult {
  facts: UsageFact[]
  coverageIssues: CoverageIssue[]
}

export function factKey(fact: Pick<UsageFact, 'day' | 'client' | 'provider' | 'modelId'>): string {
  return [fact.day, fact.client, fact.provider ?? '', fact.modelId ?? ''].join('\u001f')
}

/**
 * Conservative replacement/merge for Tokscale's current report projections.
 * v4.23.1 graph rows are day/client/provider/model rows without stable event or
 * session keys in the same projection. Increases are treated as the normal
 * observation lineage; decreases and overlapping removals cannot be proven to
 * be corrections, so they are quarantined as conflicts rather than silently
 * added to or subtracted from history.
 */
export function reconcileFacts(previous: readonly UsageFact[], incoming: readonly UsageFact[], run: RunRecord): ReconcileResult {
  const issues: CoverageIssue[] = []
  const entries = new Map<string, UsageFact>()
  const activeKeyByNatural = new Map<string, string>()
  const conflictedNatural = new Set<string>()

  for (const fact of previous) {
    const storageKey = lineageKey(fact)
    entries.set(storageKey, fact)
    if (fact.coverage === 'conflict') conflictedNatural.add(factKey(fact))
    else activeKeyByNatural.set(factKey(fact), storageKey)
  }

  const incomingCounts = new Map<string, number>()
  for (const fact of incoming) incomingCounts.set(factKey(fact), (incomingCounts.get(factKey(fact)) ?? 0) + 1)
  const incomingNaturals = new Set(incoming.map(factKey))
  const incomingDaysClients = new Set(incoming.map((fact) => `${fact.day}\u001f${fact.client}`))
  const consumedNaturals = new Set<string>()
  const issued = new Set<string>()

  const issue = (code: string, message: string, fact: UsageFact): void => {
    const key = `${code}:${factKey(fact)}`
    if (issued.has(key)) return
    issued.add(key)
    issues.push({ code, message, day: fact.day, client: fact.client })
  }

  const markActiveConflict = (natural: string): void => {
    const key = activeKeyByNatural.get(natural)
    if (!key) return
    const active = entries.get(key)
    if (!active) return
    entries.set(key, { ...active, coverage: 'conflict' })
    conflictedNatural.add(natural)
  }

  const insertConflict = (fact: UsageFact, reason: string): void => {
    const natural = factKey(fact)
    conflictedNatural.add(natural)
    entries.set(lineageKey(fact), {
      ...fact,
      coverage: 'conflict',
      provenanceId: fact.provenanceId
    })
    issue('conflict-without-stable-key', `${fact.day} ${fact.client}/${fact.modelId ?? 'unknown'} is quarantined: ${reason}. Tokscale's aggregate projection cannot prove the correct lineage.`, fact)
  }

  for (const fact of incoming) {
    const natural = factKey(fact)
    consumedNaturals.add(natural)
    const duplicateInRun = (incomingCounts.get(natural) ?? 0) > 1
    if (duplicateInRun) {
      markActiveConflict(natural)
      insertConflict(fact, 'the same day/client/provider/model aggregate appears more than once in one report')
      continue
    }
    if (conflictedNatural.has(natural)) {
      insertConflict(fact, 'a prior conflicting observation exists and aggregate-only output cannot resolve it')
      continue
    }

    const activeKey = activeKeyByNatural.get(natural)
    const active = activeKey ? entries.get(activeKey) : undefined
    if (!active) {
      const key = lineageKey(fact)
      entries.set(key, fact)
      activeKeyByNatural.set(natural, key)
      continue
    }

    if (active.reportingTimezone !== fact.reportingTimezone) {
      markActiveConflict(natural)
      insertConflict(fact, `the reporting timezone changed from ${active.reportingTimezone} to ${fact.reportingTimezone}`)
      continue
    }
    if (fact.total !== null && active.total !== null && compareCount(fact.total, active.total) < 0) {
      markActiveConflict(natural)
      insertConflict(fact, `the aggregate decreased from ${active.total} to ${fact.total}, which may be a correction or partial source deletion`)
      continue
    }

    entries.delete(activeKey as string)
    const nextKey = lineageKey(fact)
    entries.set(nextKey, {
      ...fact,
      coverage: fact.coverage === 'observed' ? 'partial' : fact.coverage
    })
    activeKeyByNatural.set(natural, nextKey)
  }

  for (const [key, old] of [...entries.entries()]) {
    const natural = factKey(old)
    if (consumedNaturals.has(natural)) continue
    const overlapsCurrentObservation = incomingDaysClients.has(`${old.day}\u001f${old.client}`)
    if (!overlapsCurrentObservation) {
      if (old.coverage !== 'conflict') entries.set(key, { ...old, coverage: 'archived' })
      continue
    }
    entries.set(key, { ...old, coverage: 'conflict' })
    conflictedNatural.add(natural)
    issue(
      'overlapping-removal-without-stable-key',
      `${old.day} ${old.client}/${old.modelId ?? 'unknown'} disappeared while the same day/client still has observations; exact deletion vs correction cannot be proven.`,
      old
    )
  }

  if (incoming.length > 0) {
    issues.push({
      code: 'upstream-granularity-unproven',
      message: 'Tokscale v4.23.1 graph output does not expose stable event keys in the day projection; totals are useful observations, not proof of complete history reconciliation.'
    })
  }

  return {
    facts: [...entries.values()].sort((a, b) => `${a.day}${factKey(a)}${a.provenanceId}`.localeCompare(`${b.day}${factKey(b)}${b.provenanceId}`)),
    coverageIssues: issues
  }
}

function lineageKey(fact: UsageFact): string {
  return `${factKey(fact)}\u001e${fact.provenanceId}`
}

export function emptyDocument(hostKey: string, now: string): StoreDocument {
  return {
    schemaVersion: 1,
    hostKey,
    createdAt: now,
    updatedAt: now,
    revision: 0,
    runs: [],
    facts: [],
    projections: [],
    coverageIssues: []
  }
}
