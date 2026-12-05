import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import { FileRepository, defaultDataDirectory } from './storage/fileStore'
import { UsageService } from './worker/service'
import { createUsageService, installManagedCli, OrcaKeyValueStore, readRuntimeSettings, validateRuntimeSettingsPatch } from './worker/orcaService'
import { statusBarPresentation } from './worker/statusBar'
import { shouldNotifyError } from './worker/notifications'
import * as path from 'node:path'

const allowedSettingKeys = new Set(['refreshMinutes', 'currency', 'colorMode', 'workspaceScope', 'language', 'statusMetric', 'showStatusBar', 'cliPath'])
let timer: number | null = null
let startupTimer: number | null = null
let service: UsageService | null = null
let workerApi: OrcaWorkerApi | null = null

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  workerApi = orca
  const dataDirectory = defaultDataDirectory()
  const repository = new FileRepository(dataDirectory)
  const kv = new OrcaKeyValueStore(orca)
  const settingsValues = readRuntimeSettings(await orca.settings.get())
  const installDirectory = path.join(dataDirectory, 'cli')
  service = createUsageService(orca, repository, settingsValues, kv, installDirectory)

  const postChanged = async (): Promise<void> => {
    if (!service) return
    const state = await stateWithCapabilities(service)
    orca.panels.post('usage.changed', { revision: state.revision, state: state.state, lastSuccessAt: state.lastSuccessAt })
  }

  const updateStatusBar = async (): Promise<void> => {
    if (!service || !orca.host.has('statusBar.update')) return
    try {
      const settings = service.settings()
      if (!settings.showStatusBar) {
        await orca.host.call('statusBar.update', { id: 'usage', visible: false })
        return
      }
      const overview = await service.overview({ range: '30d' })
      const presentation = statusBarPresentation(settings, overview)
      await orca.host.call('statusBar.update', {
        id: 'usage',
        text: presentation.text,
        icon: presentation.icon,
        tone: presentation.tone,
        tooltip: presentation.tooltip,
        visible: presentation.visible
      })
    } catch (error) {
      orca.log(`status bar update failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const notifyError = async (error: unknown): Promise<void> => {
    const message = error instanceof Error ? error.message : String(error)
    try {
      const previous = await kv.get('lastNotification')
      const now = Date.now()
      if (!shouldNotifyError(previous, message, now)) return
      await kv.set('lastNotification', { message, at: now })
      if (orca.host.has('notifications.show')) {
        await orca.host.call('notifications.show', { title: 'Token Usage collection failed', body: message.slice(0, 240) })
      }
    } catch (notificationError) {
      orca.log(`notification failed: ${notificationError instanceof Error ? notificationError.message : String(notificationError)}`)
    }
  }

  const runRefresh = async (reason: string) => {
    if (!service) throw new Error('worker is not initialized')
    try {
      const state = await service.refresh(reason)
      await updateStatusBar()
      await postChanged()
      return stateWithCapabilities(service)
    } catch (error) {
      await notifyError(error)
      await updateStatusBar()
      await postChanged()
      throw error
    }
  }

  const reschedule = async (): Promise<void> => {
    if (timer !== null) clearInterval(timer)
    timer = null
    if (!service || !(await service.collectionConsented())) return
    const minutes = service.settings().refreshMinutes
    timer = setInterval(() => {
      void runRefresh('scheduled').catch((error) => orca.log(`scheduled refresh failed: ${error instanceof Error ? error.message : String(error)}`))
    }, minutes * 60_000)
  }

  orca.panels.handle('usage.state', async () => stateWithCapabilities(service!))
  orca.panels.handle('usage.enableCollection', async () => {
    const state = await service!.enableCollection()
    await reschedule()
    await postChanged()
    return stateWithCapabilities(service!)
  })
  orca.panels.handle('usage.disableCollection', async () => {
    const state = await service!.disableCollection()
    await reschedule()
    await postChanged()
    return stateWithCapabilities(service!)
  })
  orca.panels.handle('usage.refresh', async (input) => runRefresh(input.reason ?? 'manual'))
  orca.panels.handle('usage.overview', async (input) => service!.overview(input ?? {}))
  orca.panels.handle('usage.day', async ({ date }) => service!.day(date))
  orca.panels.handle('usage.workspace', async (input) => service!.workspace(input.workspaceId))
  orca.panels.handle('usage.settings.get', async () => service!.settings())
  orca.panels.handle('usage.settings.set', async (input) => {
    const patch = validateRuntimeSettingsPatch(input as Record<string, unknown>)
    for (const [key, value] of Object.entries(patch)) {
      if (!allowedSettingKeys.has(key)) continue
      await orca.settings.set(key, value as never)
      ;(settingsValues as unknown as Record<string, unknown>)[key] = value
    }
    await reschedule()
    await updateStatusBar()
    return service!.settings()
  })
  orca.panels.handle('usage.installCli', async ({ confirm }) => {
    if (!confirm) {
      const error = new Error('install requires explicit confirmation')
      ;(error as Error & { code?: string }).code = 'approval_required'
      throw error
    }
    await installManagedCli(kv, installDirectory)
    return stateWithCapabilities(service!)
  })
  orca.panels.handle('usage.backup.export', async () => ({
    json: await service!.backupExport(),
    suggestedName: `token-usage-backup-${new Date().toISOString().slice(0, 10)}.json`
  }))
  orca.panels.handle('usage.backup.preview', async ({ json }) => service!.backupPreview(json))
  orca.panels.handle('usage.backup.restore', async ({ json, confirm }) => {
    const preview = await service!.backupRestore(json, confirm)
    await postChanged()
    return preview
  })

  orca.commands.register('tokenUsage.open', () => 'Open the Token Usage panel from the right sidebar. Orca 1.4.281 has no public API for a worker to focus a specific panel.')
  orca.commands.register('tokenUsage.refresh', async () => {
    await runRefresh('command')
    return 'Token Usage refreshed'
  })
  orca.events.on('workspace.changed', () => {
    void postChanged()
  })
  orca.settings.onDidChange(() => {
    void (async () => {
      const next = readRuntimeSettings(await orca.settings.get())
      for (const key of Object.keys(next) as (keyof typeof next)[]) {
        ;(settingsValues as unknown as Record<string, unknown>)[key] = next[key]
      }
      await reschedule()
      await updateStatusBar()
    })().catch((error) => orca.log(`settings reload failed: ${error instanceof Error ? error.message : String(error)}`))
  })

  await reschedule()
  if (await service.collectionConsented()) {
    startupTimer = setTimeout(() => {
      void runRefresh('startup').catch((error) => orca.log(`startup refresh failed: ${error instanceof Error ? error.message : String(error)}`))
    }, 500)
  }
  await updateStatusBar()
}

async function stateWithCapabilities(service: UsageService) {
  const state = await service.state()
  if (workerApi) state.capabilities = workerApi.grantedCapabilities
  return state
}

export async function deactivate(): Promise<void> {
  if (timer !== null) clearInterval(timer)
  if (startupTimer !== null) clearTimeout(startupTimer)
  timer = null
  startupTimer = null
  service = null
  workerApi = null
}
