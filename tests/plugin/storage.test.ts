import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileRepository, parseDocument } from '../../src/storage/fileStore'
import { migrateStoreDocument, validateStoreDocumentErrors } from '../../src/storage/migrations'
import { fact } from './helpers'

function tempRepository(): { repository: FileRepository; directory: string } {
  const directory = mkdtempSync(join(tmpdir(), 'token-usage-store-'))
  return { repository: new FileRepository(directory), directory }
}

test('initializes a schema-valid document and persists mutations even when the transaction returns a primitive', async () => {
  const { repository } = tempRepository()
  const initial = await repository.read()
  assert.equal(initial.schemaVersion, 1)
  assert.equal(initial.revision, 0)
  const result = await repository.transact((document) => {
    document.revision = 1
    document.facts.push(fact())
    return 'done'
  })
  assert.equal(result, 'done')
  const stored = await repository.read()
  assert.equal(stored.revision, 1)
  assert.equal(stored.facts.length, 1)
  assert.equal(stored.facts[0].total, '137')
})

test('store generations are immutable and reject a different document at the same revision', async () => {
  const { repository } = tempRepository()
  const document = await repository.read()
  document.revision = 5
  repository.replace(document)
  const conflicting = structuredClone(document)
  conflicting.facts.push(fact())
  assert.throws(() => repository.replace(conflicting), /immutable store generation/)
  const stored = await repository.read()
  assert.equal(stored.facts.length, 0)
})

test('a torn or corrupt current generation falls back to the newest readable generation', async () => {
  const { repository, directory } = tempRepository()
  await repository.read()
  await repository.transact((document) => {
    document.revision = 1
    document.facts.push(fact())
    return document
  })
  assert.equal((await repository.read()).revision, 1)
  writeFileSync(join(directory, 'store-1.json'), '{"schemaVersion":1,"hostKey":', 'utf8')
  const fallback = await repository.read()
  assert.equal(fallback.revision, 0)
  assert.equal(fallback.facts.length, 0)
})

test('read fails closed with a corruption error when no valid generation remains', async () => {
  const { repository, directory } = tempRepository()
  await repository.read()
  writeFileSync(join(directory, 'store-0.json'), 'not json', 'utf8')
  await assert.rejects(() => repository.read(), /corrupt; no readable generation/)
})

test('unsupported past or future schema versions fail migration explicitly', () => {
  assert.throws(() => migrateStoreDocument({ schemaVersion: 0, facts: [] }), /no registered migration path/)
  assert.throws(() => migrateStoreDocument({ schemaVersion: 2, facts: [] }), /no registered migration path/)
  assert.throws(() => parseDocument('{"schemaVersion":2}'), /unsupported store schema/)
})

test('schema validation rejects malformed token counts and invalid dates instead of normalizing them', async () => {
  const { repository } = tempRepository()
  const document = await repository.read()
  const badFact = fact({ total: '-1' })
  const bad = { ...document, revision: 1, facts: [badFact] }
  assert.ok(validateStoreDocumentErrors(bad).some((error) => error.includes('total')))
  const badDate = { ...document, revision: 1, facts: [fact({ day: '2025-02-30' })] }
  assert.ok(validateStoreDocumentErrors(badDate).some((error) => error.includes('day')))
})

test('every write creates a daily backup snapshot and retains at most seven day generations', async () => {
  const { repository, directory } = tempRepository()
  await repository.read()
  const backupDirectory = join(directory, 'backups')
  assert.ok(existsSync(backupDirectory))
  assert.equal(readdirSync(backupDirectory).filter((name) => name.startsWith('backup-')).length, 1)
  for (let index = 0; index < 9; index += 1) {
    writeFileSync(join(backupDirectory, `backup-2000-01-0${index + 1}.json`), '{}', 'utf8')
  }
  await repository.transact((document) => {
    document.revision = 2
    return document
  })
  const backups = readdirSync(backupDirectory).filter((name) => /^backup-\d{4}-\d{2}-\d{2}\.json$/.test(name))
  assert.equal(backups.length, 7)
  assert.ok(backups.some((name) => name !== 'backup-2000-01-01.json'))
  const current = backups.sort().at(-1)
  assert.ok(current)
  assert.doesNotThrow(() => parseDocument(readFileSync(join(backupDirectory, current), 'utf8')))
})

test('a stale writer lock is recovered while a valid store remains readable', async () => {
  const { repository, directory } = tempRepository()
  await repository.read()
  const lock = join(directory, 'writer.lock')
  writeFileSync(join(directory, 'lock-marker'), 'x', 'utf8')
  const { mkdirSync } = await import('node:fs')
  mkdirSync(lock)
  const old = new Date(Date.now() - 121_000)
  utimesSync(lock, old, old)
  await repository.transact((document) => {
    document.revision = 3
    return document
  })
  assert.equal((await repository.read()).revision, 3)
})
