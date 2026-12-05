import type { OrcaWorkerApi } from 'orca/worker'
import type { KeyValueStore, RuntimeSettings, WorkspaceDescriptor } from './service'
import { UsageService, defaultSettings } from './service'
import type { Repository } from '../storage/fileStore'
import type { TokscaleAdapter } from '../adapters/tokscale/cli'
import { adapterFromEnvironment, installTokscale, pluginManagedCliEntry, TokscaleCliAdapter } from '../adapters/tokscale/cli'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TOKSCALE_SUPPORTED_VERSION } from '../shared/model'

export class OrcaKeyValueStore implements KeyValueStore {
  constructor(readonly orca: OrcaWorkerApi) {}
  async get(key: string): Promise<unknown> {
    return this.orca.storage.get(key)
  }
  async set(key: string, value: unknown): Promise<void> {
    if (value === null || value === undefined) {
      await this.orca.storage.delete(key)
      return
    }
    await this.orca.storage.set(key, value as never)
  }
}

export function readRuntimeSettings(raw: Record<string, unknown>): RuntimeSettings {
  return {
    refreshMinutes: integer(raw.refreshMinutes, defaultSettings.refreshMinutes, 1, 1440),
    currency: raw.currency === 'JPY' ? 'JPY' : 'USD',
    colorMode: raw.colorMode === 'model' ? 'model' : 'green',
    workspaceScope: raw.workspaceScope === 'repository' ? 'repository' : 'worktree',
    language: raw.language === 'en' || raw.language === 'ja' ? raw.language : 'auto',
    statusMetric: ['today', 'week', 'month', 'all', 'cost'].includes(String(raw.statusMetric)) ? (raw.statusMetric as RuntimeSettings['statusMetric']) : 'today',
    showStatusBar: raw.showStatusBar !== false,
    cliPath: typeof raw.cliPath === 'string' ? raw.cliPath.trim() : ''
  }
}


export function validateRuntimeSettingsPatch(input: Record<string, unknown>): Partial<RuntimeSettings> {
  const output: Partial<RuntimeSettings> = {}
  for (const [key, value] of Object.entries(input)) {
    switch (key) {
      case 'refreshMinutes':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1440) throw new Error('refreshMinutes must be an integer from 1 to 1440')
        output.refreshMinutes = value
        break
      case 'currency':
        if (value !== 'USD' && value !== 'JPY') throw new Error('currency must be USD or JPY')
        output.currency = value
        break
      case 'colorMode':
        if (value !== 'green' && value !== 'model') throw new Error('colorMode must be green or model')
        output.colorMode = value
        break
      case 'workspaceScope':
        if (value !== 'worktree' && value !== 'repository') throw new Error('workspaceScope must be worktree or repository')
        output.workspaceScope = value
        break
      case 'language':
        if (value !== 'auto' && value !== 'en' && value !== 'ja') throw new Error('language must be auto, en or ja')
        output.language = value
        break
      case 'statusMetric':
        if (!['today', 'week', 'month', 'all', 'cost'].includes(String(value))) throw new Error('statusMetric is invalid')
        output.statusMetric = value as RuntimeSettings['statusMetric']
        break
      case 'showStatusBar':
        if (typeof value !== 'boolean') throw new Error('showStatusBar must be boolean')
        output.showStatusBar = value
        break
      case 'cliPath':
        if (typeof value !== 'string' || value.length > 1024) throw new Error('cliPath must be a string of at most 1024 characters')
        output.cliPath = value.trim()
        break
      default:
        break
    }
  }
  return output
}

function integer(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback
}

export class DynamicTokscaleAdapter implements TokscaleAdapter {
  constructor(
    readonly kv: KeyValueStore,
    readonly installDirectory: string,
    readonly cliPath: () => string
  ) {}

  async detect() {
    return (await this.inner()).detect()
  }

  async collect(context: Parameters<TokscaleAdapter['collect']>[0]) {
    return (await this.inner()).collect(context)
  }

  private async inner(): Promise<TokscaleAdapter> {
    if (process.env.TOKEN_USAGE_TOKSCALE_FIXTURE_DIR) return adapterFromEnvironment()
    const configured = this.cliPath()
    if (configured) return new TokscaleCliAdapter(configured)
    const managed = pluginManagedCliEntry(this.installDirectory)
    if (fs.existsSync(managed)) return new TokscaleCliAdapter(managed)
    return new TokscaleCliAdapter('tokscale')
  }
}

export function createUsageService(
  orca: OrcaWorkerApi,
  repository: Repository,
  settings: RuntimeSettings,
  kv: KeyValueStore,
  installDirectory: string
): UsageService {
  const adapter = new DynamicTokscaleAdapter(kv, installDirectory, () => settings.cliPath)
  return new UsageService({
    repository,
    adapter,
    kv,
    settings,
    workspaces: async () => {
      if (!orca.host.has('workspace.list')) return []
      const result = await orca.host.call('workspace.list', { includeStatus: false })
      return result.workspaces.map((workspace): WorkspaceDescriptor => ({
        id: workspace.id,
        name: workspace.name,
        path: workspace.path,
        branch: workspace.branch,
        hostId: workspace.hostId,
        kind: workspace.kind
      }))
    }
  })
}

export async function installManagedCli(kv: KeyValueStore, installDirectory: string): Promise<void> {
  const installed = await installTokscale(installDirectory)
  await kv.set('cliExecutable', installed.executable)
  await kv.set('cliInstall', {
    version: installed.version,
    executable: installed.executable,
    installedAt: new Date().toISOString(),
    source: `npm tokscale@${TOKSCALE_SUPPORTED_VERSION}`,
    managed: true
  })
}
