import type { BackupExport, BackupPreview, StoreDocument } from '../shared/model'
import { stableStringify } from '../shared/json'
import { createHash } from 'node:crypto'
import { validateStoreDocument } from './migrations'

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function checksumData(data: StoreDocument): string {
  return sha256(stableStringify(data))
}

export function exportBackup(document: StoreDocument, now = new Date().toISOString()): BackupExport {
  return {
    manifest: {
      format: 'token-usage-backup',
      schemaVersion: 1,
      createdAt: now,
      hostKey: document.hostKey,
      revision: document.revision,
      checksum: checksumData(document)
    },
    data: document
  }
}

export const MAX_BACKUP_BYTES = 32 * 1024 * 1024

export function parseBackup(text: string): { backup?: BackupExport; preview: BackupPreview } {
  try {
    if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) return { preview: { valid: false, error: `backup exceeds the ${MAX_BACKUP_BYTES} byte size limit` } }
    const value = JSON.parse(text) as BackupExport
    if (value?.manifest?.format !== 'token-usage-backup') return { preview: { valid: false, error: 'not a Token Usage backup' } }
    if (value.manifest.schemaVersion !== 1) return { preview: { valid: false, error: `unsupported backup schema ${String(value.manifest.schemaVersion)}` } }
    if (value.data?.schemaVersion !== 1) return { preview: { valid: false, error: 'backup data schema is unsupported' } }
    try {
      validateStoreDocument(value.data)
    } catch (error) {
      return { preview: { valid: false, error: `backup data is invalid: ${error instanceof Error ? error.message : String(error)}` } }
    }
    if (value.manifest.hostKey !== value.data.hostKey) return { preview: { valid: false, error: 'manifest hostKey does not match backup data' } }
    if (value.manifest.revision !== value.data.revision) return { preview: { valid: false, error: 'manifest revision does not match backup data' } }
    if (typeof value.manifest.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(value.manifest.checksum)) return { preview: { valid: false, error: 'manifest checksum is invalid' } }
    const checksum = checksumData(value.data)
    if (checksum !== value.manifest.checksum) return { preview: { valid: false, error: 'checksum mismatch' } }
    return {
      backup: value,
      preview: {
        valid: true,
        schemaVersion: value.manifest.schemaVersion,
        createdAt: value.manifest.createdAt,
        revision: value.data.revision,
        factCount: value.data.facts.length,
        projectionCount: value.data.projections.length,
        checksum
      }
    }
  } catch (error) {
    return { preview: { valid: false, error: error instanceof Error ? error.message : String(error) } }
  }
}
