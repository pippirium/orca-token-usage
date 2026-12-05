import type { ProjectionEntry, UsageFact } from '../../shared/model'
import { TOKSCALE_SUPPORTED_VERSION } from '../../shared/model'
import { parseJsonLossless, stableStringify } from '../../shared/json'
import { normalizeGraphReport, normalizeModelProjection, type NormalizeContext } from './normalize'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createHash } from 'node:crypto'

export interface CommandResult {
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
}

export type CommandRunner = (command: string, args: readonly string[], options?: { timeoutMs?: number; maxBytes?: number }) => Promise<CommandResult>

export interface CollectedReports {
  cliVersion: string | null
  facts: UsageFact[]
  projections: ProjectionEntry[]
  warnings: string[]
  sourceHash: string
}

export class CliError extends Error {
  constructor(
    message: string,
    readonly code: 'notFound' | 'failed' | 'invalidOutput' | 'timeout' | 'incompatible',
    readonly detail?: string
  ) {
    super(message)
  }
}

export function spawnRunner(command: string, args: readonly string[], options: { timeoutMs?: number; maxBytes?: number } = {}): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? 120_000
  const maxBytes = options.maxBytes ?? 32 * 1024 * 1024
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, { shell: false, windowsHide: true })
    } catch (error) {
      reject(error)
      return
    }
    let stdout = ''
    let stderr = ''
    let bytes = 0
    let timedOut = false
    let tooLarge = false
    const decoder = new TextDecoder()
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGTERM')
      } catch {
        // Close/error reports the terminal state.
      }
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      bytes += chunk.byteLength
      if (bytes > maxBytes) {
        tooLarge = true
        child.kill('SIGTERM')
        return
      }
      stdout += decoder.decode(chunk, { stream: true })
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 8192) stderr += new TextDecoder().decode(chunk, { stream: true })
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? (timedOut || tooLarge ? 124 : 1), stdout, stderr, timedOut: timedOut || tooLarge })
    })
  })
}

export interface TokscaleAdapter {
  detect(): Promise<{ status: 'found' | 'notFound' | 'incompatible'; version: string | null; path: string | null }>
  collect(context: NormalizeContext): Promise<CollectedReports>
}

export class TokscaleCliAdapter implements TokscaleAdapter {
  constructor(
    readonly executable: string,
    readonly runner: CommandRunner = spawnRunner,
    readonly timeoutMs = 120_000
  ) {}

  async detect(): Promise<{ status: 'found' | 'notFound' | 'incompatible'; version: string | null; path: string | null }> {
    try {
      const result = await this.runner(this.executable, ['--version'], { timeoutMs: 10_000, maxBytes: 256 * 1024 })
      if (result.code !== 0) return { status: 'notFound', version: null, path: null }
      const version = parseVersion(result.stdout)
      if (!version) return { status: 'incompatible', version: null, path: this.executable }
      if (version !== TOKSCALE_SUPPORTED_VERSION) return { status: 'incompatible', version, path: this.executable }
      return { status: 'found', version, path: this.executable }
    } catch {
      return { status: 'notFound', version: null, path: null }
    }
  }

  async collect(context: NormalizeContext): Promise<CollectedReports> {
    const detection = await this.detect()
    if (detection.status !== 'found') throw new CliError(`Tokscale CLI is ${detection.status}`, detection.status === 'incompatible' ? 'incompatible' : 'notFound')
    const graph = await this.runJson(['--offline', 'graph', '--no-spinner'], 'graph')
    const sessions = await this.runJson(['--offline', 'models', '--json', '--no-spinner', '--group-by', 'client,session,model'], 'session projection')
    const workspace = await this.runJson(['--offline', 'models', '--json', '--no-spinner', '--group-by', 'workspace,model', '--merge-worktrees'], 'workspace projection')
    const graphNormalized = normalizeGraphReport(graph.value, context)
    const sessionsNormalized = normalizeModelProjection(sessions.value, context, 'session')
    const workspaceNormalized = normalizeModelProjection(workspace.value, context, 'workspace')
    const errors = [...graphNormalized.errors, ...sessionsNormalized.errors, ...workspaceNormalized.errors]
    if (errors.length > 0) throw new CliError(`Tokscale output failed validation: ${errors[0]}`, 'invalidOutput', errors.join('\n'))
    const hash = createHash('sha256').update(stableStringify([graph, sessions, workspace])).digest('hex')
    return {
      cliVersion: detection.version,
      facts: graphNormalized.values,
      projections: [...sessionsNormalized.values, ...workspaceNormalized.values],
      warnings: [...stderrWarnings([graph.stderr, sessions.stderr, workspace.stderr]), ...graphNormalized.warnings, ...sessionsNormalized.warnings, ...workspaceNormalized.warnings],
      sourceHash: hash
    }
  }

  private async runJson(args: readonly string[], label: string): Promise<{ value: unknown; stderr: string }> {
    const result = await this.runner(this.executable, args, { timeoutMs: this.timeoutMs, maxBytes: 48 * 1024 * 1024 })
    if (result.timedOut) throw new CliError(`Tokscale ${label} timed out`, 'timeout', sanitizeStderr(result.stderr))
    if (result.code !== 0) throw new CliError(`Tokscale ${label} exited with ${result.code}`, 'failed', sanitizeStderr(result.stderr))
    try {
      return { value: parseJsonLossless(result.stdout), stderr: result.stderr }
    } catch (error) {
      throw new CliError(`Tokscale ${label} did not produce valid JSON`, 'invalidOutput', error instanceof Error ? error.message : String(error))
    }
  }
}

export class FixtureTokscaleAdapter implements TokscaleAdapter {
  constructor(readonly directory: string) {}

  async detect(): Promise<{ status: 'found'; version: string | null; path: string | null }> {
    const versionPath = path.join(this.directory, 'version.txt')
    return {
      status: 'found',
      version: fs.existsSync(versionPath) ? fs.readFileSync(versionPath, 'utf8').trim() : TOKSCALE_SUPPORTED_VERSION,
      path: `fixture:${this.directory}`
    }
  }

  async collect(context: NormalizeContext): Promise<CollectedReports> {
    const detection = await this.detect()
    const graph = readFixtureJson(this.directory, 'graph.json')
    const sessions = readFixtureJson(this.directory, 'sessions.json')
    const workspace = readFixtureJson(this.directory, 'workspace.json')
    const graphNormalized = normalizeGraphReport(graph, context)
    const sessionsNormalized = normalizeModelProjection(sessions, context, 'session')
    const workspaceNormalized = normalizeModelProjection(workspace, context, 'workspace')
    const errors = [...graphNormalized.errors, ...sessionsNormalized.errors, ...workspaceNormalized.errors]
    if (errors.length > 0) throw new CliError(`fixture output failed validation: ${errors[0]}`, 'invalidOutput', errors.join('\n'))
    return {
      cliVersion: detection.version,
      facts: graphNormalized.values,
      projections: [...sessionsNormalized.values, ...workspaceNormalized.values],
      warnings: [...graphNormalized.warnings, ...sessionsNormalized.warnings, ...workspaceNormalized.warnings],
      sourceHash: createHash('sha256').update(stableStringify([graph, sessions, workspace])).digest('hex')
    }
  }
}

function readFixtureJson(directory: string, name: string): unknown {
  return parseJsonLossless(fs.readFileSync(path.join(directory, name), 'utf8'))
}

export function adapterFromEnvironment(fallbackExecutable = 'tokscale'): TokscaleAdapter {
  const fixtureDirectory = process.env.TOKEN_USAGE_TOKSCALE_FIXTURE_DIR
  if (fixtureDirectory) return new FixtureTokscaleAdapter(fixtureDirectory)
  return new TokscaleCliAdapter(process.env.TOKEN_USAGE_CLI_PATH ?? fallbackExecutable)
}

export function parseVersion(output: string): string | null {
  const match = /(?:tokscale\s*)?v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(output.trim())
  return match?.[1] ?? null
}

function sanitizeStderr(text: string): string {
  return text.replace(/(token|key|secret|password)=([^\s&]+)/gi, '$1=<redacted>').slice(0, 1200)
}

function stderrWarnings(streams: readonly string[]): string[] {
  const seen = new Set<string>()
  const warnings: string[] = []
  for (const stream of streams) {
    for (const line of sanitizeStderr(stream).split(/\r?\n/)) {
      const warning = line.trim()
      if (!warning || seen.has(warning)) continue
      seen.add(warning)
      warnings.push(warning)
    }
  }
  return warnings
}

export function pluginManagedCliEntry(installDirectory: string): string {
  return path.join(installDirectory, 'node_modules', '@tokscale', 'cli', 'bin.js')
}

export async function installTokscale(installDirectory: string, runner: CommandRunner = spawnRunner): Promise<{ executable: string; version: string }> {
  fs.mkdirSync(installDirectory, { recursive: true })
  const result = await runner('npm', ['install', '--prefix', installDirectory, '--no-save', '--no-audit', '--no-fund', `tokscale@${TOKSCALE_SUPPORTED_VERSION}`], {
    timeoutMs: 180_000,
    maxBytes: 4 * 1024 * 1024
  })
  if (result.code !== 0) throw new CliError(`npm install failed with ${result.code}`, 'failed', sanitizeStderr(result.stderr))
  const entry = pluginManagedCliEntry(installDirectory)
  if (!fs.existsSync(entry)) throw new CliError('npm install completed but @tokscale/cli/bin.js is missing', 'failed')
  return { executable: entry, version: TOKSCALE_SUPPORTED_VERSION }
}
