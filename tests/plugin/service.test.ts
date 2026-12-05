import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileRepository } from '../../src/storage/fileStore'
import { MemoryKeyValueStore, UsageService } from '../../src/worker/service'
import { FixtureTokscaleAdapter, type TokscaleAdapter } from '../../src/adapters/tokscale/cli'
import { exportBackup } from '../../src/storage/backup'
import { fact } from './helpers'

function serviceWith(adapter: TokscaleAdapter, kv = new MemoryKeyValueStore(), workspaces: never[] = []): { service: UsageService; repository: FileRepository; kv: MemoryKeyValueStore } {
  const repository = new FileRepository(mkdtempSync(join(tmpdir(), 'token-usage-service-')))
  const service = new UsageService({
    repository,
    adapter,
    kv,
    workspaces: async () => workspaces,
    now: () => new Date('2025-01-03T12:00:00Z')
  })
  return { service, repository, kv }
}

test('fixture collection commits one revision, exact totals, projections and partial quality state', async () => {
  const { service, repository } = serviceWith(new FixtureTokscaleAdapter('fixtures/tokscale'))
  await service.enableCollection()
  await service.refresh('test')
  const state = await service.state()
  assert.equal(state.state, 'partial')
  assert.ok(state.lastSuccessAt)
  const document = await repository.read()
  assert.equal(document.facts.length, 1)
  assert.equal(document.projections.length, 3)
  assert.equal(document.runs.at(-1)?.status, 'partial')
  const overview = await service.overview({})
  assert.equal(overview.totals.all.total, '137')
  assert.equal(overview.cost.usd, '1.25')
  assert.equal(overview.cost.jpy, null)
})


test('state does not probe the CLI before collection consent', async () => {
  let detections = 0
  const adapter: TokscaleAdapter = {
    detect: async () => {
      detections += 1
      return { status: 'found', version: '4.23.1', path: 'probe' }
    },
    collect: async () => {
      throw new Error('not used')
    }
  }
  const { service } = serviceWith(adapter)
  const disabled = await service.state()
  assert.equal(disabled.state, 'disabled')
  assert.equal(disabled.cli.status, 'unknown')
  assert.equal(detections, 0)
  await service.enableCollection()
  const enabled = await service.state()
  assert.equal(enabled.cli.status, 'found')
  assert.equal(detections, 2)
})

test('concurrent refresh requests join the same collection rather than overlapping CLI runs', async () => {
  let collections = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const adapter: TokscaleAdapter = {
    detect: async () => ({ status: 'found', version: '4.23.1', path: 'fixture' }),
    collect: async () => {
      collections += 1
      await gate
      return { cliVersion: '4.23.1', facts: [], projections: [], warnings: [], sourceHash: 'x' }
    }
  }
  const { service } = serviceWith(adapter)
  await service.enableCollection()
  const first = service.refresh('one')
  const second = service.refresh('two')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(collections, 1)
  release()
  await Promise.all([first, second])
  assert.equal(collections, 1)
})

test('collection failure preserves last-known-good facts and records the error state', async () => {
  let fail = false
  const adapter: TokscaleAdapter = {
    detect: async () => ({ status: 'found', version: '4.23.1', path: 'fixture' }),
    collect: async () => {
      if (fail) throw new Error('boom')
      return { cliVersion: '4.23.1', facts: [fact()], projections: [], warnings: [], sourceHash: 'x' }
    }
  }
  const { service, repository } = serviceWith(adapter)
  await service.enableCollection()
  await service.refresh()
  fail = true
  await assert.rejects(() => service.refresh(), /boom/)
  const document = await repository.read()
  assert.equal(document.facts.length, 1)
  assert.equal(document.facts[0].total, '137')
  assert.equal(document.runs.at(-1)?.status, 'failed', JSON.stringify(document.runs))
  const state = await service.state()
  assert.equal(state.state, 'error')
  assert.equal(state.lastError, 'boom')
})

test('cached FX quotes convert USD to JPY exactly without performing network access', async () => {
  const kv = new MemoryKeyValueStore({ fxQuote: { rate: '150.5', observedAt: '2025-01-03T00:00:00Z' } })
  const { service } = serviceWith(new FixtureTokscaleAdapter('fixtures/tokscale'), kv)
  await service.enableCollection()
  await service.refresh()
  const result = await service.overview({})
  assert.equal(result.cost.jpy, '188.125')
  assert.equal(result.cost.fxRate, '150.5')
  assert.equal(result.cost.fxObservedAt, '2025-01-03T00:00:00Z')
})

test('workspace query matches the exact normalized local worktree and separates unknown rows', async () => {
  const workspaces = [{
    id: 'w1', name: 'example-worktree', path: '/tmp/example-worktree', branch: 'main', hostId: 'local', kind: 'worktree'
  }] as never[]
  const { service } = serviceWith(new FixtureTokscaleAdapter('fixtures/tokscale'), new MemoryKeyValueStore(), workspaces)
  await service.enableCollection()
  await service.refresh()
  const result = await service.workspace('w1')
  assert.equal(result.rows.length, 1)
  assert.equal(result.total.total, '137')
  assert.equal(result.unknownRows.length, 1)
  assert.equal(result.limitation, null)
})

test('remote workspaces are explicit limitations rather than attributed to local usage', async () => {
  const workspaces = [{
    id: 'remote', name: 'remote', path: '/remote/path', branch: null, hostId: 'ssh:example', kind: 'worktree'
  }] as never[]
  const { service } = serviceWith(new FixtureTokscaleAdapter('fixtures/tokscale'), new MemoryKeyValueStore(), workspaces)
  const result = await service.workspace('remote')
  assert.equal(result.rows.length, 0)
  assert.equal(result.total.total, null)
  assert.match(result.limitation ?? '', /remote workspace/)
})

test('backup restore requires confirmation, rejects foreign hosts, and preserves pre-restore generations', async () => {
  const { service, repository } = serviceWith(new FixtureTokscaleAdapter('fixtures/tokscale'))
  await service.enableCollection()
  await service.refresh()
  const before = await repository.read()
  const backup = JSON.stringify(exportBackup(before, '2025-01-03T00:00:00Z'))
  await assert.rejects(() => service.backupRestore(backup, false), /explicit confirmation/)

  const foreignDocument = structuredClone(before)
  foreignDocument.hostKey = 'foreign'
  foreignDocument.facts = []
  const foreign = JSON.stringify(exportBackup(foreignDocument, '2025-01-03T00:00:00Z'))
  const rejected = await service.backupRestore(foreign, true)
  assert.equal(rejected.valid, false)
  assert.match(rejected.error ?? '', /different hostKey/)

  const restored = await service.backupRestore(backup, true)
  assert.equal(restored.valid, true)
  const after = await repository.read()
  assert.equal(after.revision, before.revision + 1)
  assert.equal(after.facts.length, before.facts.length)
})


test('partial data becomes stale when the last success is older than two refresh intervals', async () => {
  let now = new Date('2025-01-03T12:00:00Z')
  const repository = new FileRepository(mkdtempSync(join(tmpdir(), 'token-usage-service-')))
  const service = new UsageService({
    repository,
    adapter: new FixtureTokscaleAdapter('fixtures/tokscale'),
    kv: new MemoryKeyValueStore(),
    workspaces: async () => [],
    now: () => now
  })
  await service.enableCollection()
  await service.refresh()
  assert.equal((await service.state()).state, 'partial')
  now = new Date('2025-01-03T12:11:00Z')
  assert.equal((await service.state()).state, 'stale')
})
