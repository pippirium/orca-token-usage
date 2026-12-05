import type {
  BackupPreview,
  DayDetailResult,
  OverviewResult,
  PluginStateResult,
  UsageFilters,
  WorkspaceResult
} from './shared/model'
import type { RuntimeSettings } from './worker/service'

export {}

declare module 'orca' {
  interface PluginRequests {
    'usage.state': { output: PluginStateResult }
    'usage.enableCollection': { output: PluginStateResult }
    'usage.disableCollection': { output: PluginStateResult }
    'usage.refresh': { input: { reason?: string }; output: PluginStateResult }
    'usage.overview': { input: UsageFilters; output: OverviewResult }
    'usage.day': { input: { date: string }; output: DayDetailResult }
    'usage.workspace': { input: { workspaceId?: string }; output: WorkspaceResult }
    'usage.settings.get': { output: RuntimeSettings }
    'usage.settings.set': { input: Partial<RuntimeSettings>; output: RuntimeSettings }
    'usage.installCli': { input: { confirm: boolean }; output: PluginStateResult }
    'usage.backup.export': { output: { json: string; suggestedName: string } }
    'usage.backup.preview': { input: { json: string }; output: BackupPreview }
    'usage.backup.restore': { input: { json: string; confirm: boolean }; output: BackupPreview }
  }
  interface PluginPanelEvents {
    'usage.changed': { revision: number; state: string; lastSuccessAt: string | null }
  }
}
