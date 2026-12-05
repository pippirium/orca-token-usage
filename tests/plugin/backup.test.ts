import test from 'node:test'
import assert from 'node:assert/strict'
import { exportBackup, parseBackup, MAX_BACKUP_BYTES } from '../../src/storage/backup'
import { documentWith, fact } from './helpers'

test('exported backups round-trip with schema, counts and checksum preview metadata', () => {
  const document = documentWith([fact()], 12)
  const backup = exportBackup(document, '2025-01-03T00:00:00Z')
  const parsed = parseBackup(JSON.stringify(backup))
  assert.equal(parsed.preview.valid, true)
  assert.equal(parsed.preview.schemaVersion, 1)
  assert.equal(parsed.preview.revision, 12)
  assert.equal(parsed.preview.factCount, 1)
  assert.equal(parsed.preview.projectionCount, 0)
  assert.match(parsed.preview.checksum ?? '', /^[0-9a-f]{64}$/)
})

test('checksum mismatch is rejected before restore', () => {
  const backup = exportBackup(documentWith([fact()], 1), '2025-01-03T00:00:00Z')
  backup.data.facts[0].total = '138'
  const parsed = parseBackup(JSON.stringify(backup))
  assert.equal(parsed.preview.valid, false)
  assert.match(parsed.preview.error ?? '', /checksum mismatch/)
})

test('oversized backup input is rejected before JSON parsing or allocation-heavy restoration', () => {
  const oversized = `{"manifest":${' '.repeat(MAX_BACKUP_BYTES)}}`
  const parsed = parseBackup(oversized)
  assert.equal(parsed.preview.valid, false)
  assert.match(parsed.preview.error ?? '', /size limit/)
})

test('unsupported schema, malformed documents and manifest/data mismatches are rejected distinctly', () => {
  const valid = exportBackup(documentWith([fact()], 1), '2025-01-03T00:00:00Z')

  const wrongSchema = structuredClone(valid)
  wrongSchema.manifest.schemaVersion = 99 as never
  assert.match(parseBackup(JSON.stringify(wrongSchema)).preview.error ?? '', /unsupported backup schema/)

  const malformed = structuredClone(valid)
  malformed.data.facts[0].total = '-1'
  const malformedResult = parseBackup(JSON.stringify(malformed))
  assert.equal(malformedResult.preview.valid, false)
  assert.match(malformedResult.preview.error ?? '', /backup data is invalid/)

  const hostMismatch = structuredClone(valid)
  hostMismatch.manifest.hostKey = 'other'
  assert.match(parseBackup(JSON.stringify(hostMismatch)).preview.error ?? '', /hostKey does not match/)

  const revisionMismatch = structuredClone(valid)
  revisionMismatch.manifest.revision = 99
  assert.match(parseBackup(JSON.stringify(revisionMismatch)).preview.error ?? '', /revision does not match/)
})

test('invalid JSON and non-backup JSON fail with validation errors rather than throwing', () => {
  assert.equal(parseBackup('{broken').preview.valid, false)
  const parsed = parseBackup('{"hello":"world"}')
  assert.equal(parsed.preview.valid, false)
  assert.match(parsed.preview.error ?? '', /not a Token Usage backup/)
})
