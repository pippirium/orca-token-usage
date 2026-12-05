import type { StoreDocument } from '../shared/model'
import { emptyDocument } from '../domain/reconcile'
import { migrateStoreDocument, validateStoreDocument } from './migrations'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'

const CURRENT = 'CURRENT'
const LOCK = 'writer.lock'
const STORE_PATTERN = /^store-(\d+)\.json$/

export interface Repository {
  read(): Promise<StoreDocument>
  transact<T>(update: (document: StoreDocument) => T | { document: StoreDocument; result: T }): Promise<T>
  pathDescription(): string
}

function nowIso(): string {
  return new Date().toISOString()
}

/** Versioned JSON repository with one writer, immutable generations and replacement writes. This is the approved fallback while node:sqlite's ABI/availability inside Orca workers remains unvalidated. */
export class FileRepository implements Repository {
  constructor(readonly directory: string) {}

  pathDescription(): string {
    return this.directory
  }

  async read(): Promise<StoreDocument> {
    fs.mkdirSync(this.directory, { recursive: true })
    const generations = this.generationCandidates()
    const errors: string[] = []
    for (const generation of generations) {
      try {
        const text = fs.readFileSync(path.join(this.directory, generation), 'utf8')
        return parseDocument(text)
      } catch (error) {
        errors.push(`${generation}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (generations.length > 0) {
      throw new Error(`Token Usage data store is corrupt; no readable generation remains (${errors[0] ?? 'unknown error'})`)
    }
    const document = emptyDocument(randomUUID(), nowIso())
    this.writeGeneration(document)
    return document
  }

  async transact<T>(update: (document: StoreDocument) => T | { document: StoreDocument; result: T }): Promise<T> {
    this.acquireLock()
    try {
      const draft = structuredClone(await this.read())
      const outcome = update(draft) as T | { document: StoreDocument; result: T }
      if (outcome !== null && typeof outcome === 'object' && 'document' in (outcome as Record<string, unknown>)) {
        const typed = outcome as { document: StoreDocument; result: T }
        typed.document.updatedAt = nowIso()
        this.writeGeneration(typed.document)
        return typed.result
      }
      draft.updatedAt = nowIso()
      this.writeGeneration(draft)
      return outcome as T
    } finally {
      this.releaseLock()
    }
  }

  replace(document: StoreDocument): void {
    fs.mkdirSync(this.directory, { recursive: true })
    document.updatedAt = nowIso()
    this.writeGeneration(document)
  }

  private generationCandidates(): string[] {
    let files: string[] = []
    try {
      files = fs.readdirSync(this.directory) as string[]
    } catch {
      return []
    }
    const generations = files
      .map((name) => {
        const match = STORE_PATTERN.exec(name)
        return match ? { name, revision: Number(match[1]) } : null
      })
      .filter((row): row is { name: string; revision: number } => row !== null)
      .sort((a, b) => b.revision - a.revision)
    if (generations.length === 0) return []
    let current: string | null = null
    try {
      const named = fs.readFileSync(path.join(this.directory, CURRENT), 'utf8').trim()
      if (generations.some((row) => row.name === named)) current = named
    } catch {
      // A torn CURRENT is not fatal: generation files are immutable and complete ones remain readable.
    }
    return [...new Set([...(current ? [current] : []), ...generations.map((row) => row.name)])]
  }

  private writeGeneration(document: StoreDocument): void {
    fs.mkdirSync(this.directory, { recursive: true })
    if (!Number.isSafeInteger(document.revision) || document.revision < 0) throw new Error('store revision must be a non-negative integer')
    const name = `store-${document.revision}.json`
    const finalPath = path.join(this.directory, name)
    const tempPath = path.join(this.directory, `.${name}.${process.pid}.${Date.now()}.tmp`)
    validateStoreDocument(document)
    const serialized = `${JSON.stringify(document, null, 2)}\n`
    fs.writeFileSync(tempPath, serialized, { encoding: 'utf8', mode: 0o600 })
    if (fs.existsSync(finalPath)) {
      const existing = fs.readFileSync(finalPath, 'utf8')
      fs.unlinkSync(tempPath)
      if (existing !== serialized) throw new Error(`immutable store generation ${name} already exists with different content`)
    } else {
      fs.renameSync(tempPath, finalPath)
    }
    const currentTemp = path.join(this.directory, `.CURRENT.${process.pid}.${Date.now()}.tmp`)
    fs.writeFileSync(currentTemp, `${name}\n`, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(currentTemp, path.join(this.directory, CURRENT))
    writeDailyBackup(this.directory, finalPath)
    pruneGenerations(this.directory, 32)
  }

  private acquireLock(): void {
    fs.mkdirSync(this.directory, { recursive: true })
    const lockPath = path.join(this.directory, LOCK)
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        fs.mkdirSync(lockPath)
        fs.writeFileSync(path.join(lockPath, 'pid'), `${process.pid}\n`, 'utf8')
        return
      } catch {
        try {
          const age = Date.now() - fs.statSync(lockPath).mtimeMs
          if (age > 120_000) fs.rmSync(lockPath, { recursive: true, force: true })
        } catch {
          // Keep waiting below.
        }
        sleepSync(25)
      }
    }
    throw new Error('Token Usage data store is locked by another writer')
  }

  private releaseLock(): void {
    try {
      fs.rmSync(path.join(this.directory, LOCK), { recursive: true, force: true })
    } catch {
      // Unlock failure is surfaced by the next writer's stale-lock handling.
    }
  }
}

function sleepSync(milliseconds: number): void {
  const end = Date.now() + milliseconds
  while (Date.now() < end) {
    // The worker is single-threaded and lock waits are expected to be milliseconds; a bounded wait avoids undefined ordering between async transact calls.
  }
}

function pruneGenerations(directory: string, keep: number): void {
  const files = (fs.readdirSync(directory) as string[])
    .map((name) => {
      const match = STORE_PATTERN.exec(name)
      return match ? { name, revision: Number(match[1]) } : null
    })
    .filter((row): row is { name: string; revision: number } => row !== null)
    .sort((a, b) => b.revision - a.revision)
  for (const row of files.slice(keep)) {
    try {
      fs.unlinkSync(path.join(directory, row.name))
    } catch {
      // Retention failure is non-fatal and visible in disk usage, not data correctness.
    }
  }
}

export function parseDocument(text: string): StoreDocument {
  return migrateStoreDocument(JSON.parse(text))
}

function writeDailyBackup(directory: string, generationPath: string): void {
  const backupDirectory = path.join(directory, 'backups')
  fs.mkdirSync(backupDirectory, { recursive: true })
  const day = nowIso().slice(0, 10)
  const target = path.join(backupDirectory, `backup-${day}.json`)
  const temp = path.join(backupDirectory, `.backup-${day}.${process.pid}.${Date.now()}.tmp`)
  fs.writeFileSync(temp, fs.readFileSync(generationPath, 'utf8'), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temp, target)
  const backups = (fs.readdirSync(backupDirectory) as string[])
    .filter((name) => /^backup-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort()
    .reverse()
  for (const stale of backups.slice(7)) {
    try {
      fs.unlinkSync(path.join(backupDirectory, stale))
    } catch {
      // Retention failure does not affect the committed generation.
    }
  }
}

export function defaultDataDirectory(): string {
  const override = process.env.TOKEN_USAGE_DATA_DIR
  if (override) return override
  const home = process.env.HOME ?? process.env.USERPROFILE ?? '.'
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Token Usage')
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? home, 'Token Usage')
  return path.join(process.env.XDG_DATA_HOME ?? path.join(home, '.local', 'share'), 'token-usage')
}
