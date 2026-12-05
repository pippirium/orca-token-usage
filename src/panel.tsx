import {
  atom, set, read, mount, plugin, files,
  Badge, Button, Callout, Card, Checkbox, EmptyState, Heading, Input, KeyValue, List, ListItem,
  Markdown, Row, Select, Separator, Spinner, Stack, Switch, Tab, Table, Tabs, Text, Textarea, Tree
} from 'orca'
import './protocol'
import type { BackupPreview, DayDetailResult, OverviewResult, PluginStateResult, UsageFilters, WorkspaceResult } from './shared/model'
import { formatCount, formatJpy, formatUsd } from './shared/count'
import { resolveLocale, translate, type MessageKey } from './shared/i18n'
import type { RuntimeSettings } from './worker/service'

const loading = atom('token-usage.loading', true)
const state = atom<PluginStateResult | null>('token-usage.state', null)
const overview = atom<OverviewResult | null>('token-usage.overview', null)
const workspace = atom<WorkspaceResult | null>('token-usage.workspace', null)
const settings = atom<RuntimeSettings | null>('token-usage.settings', null)
const filters = atom<UsageFilters>('token-usage.filters', { range: '365d' })
const selectedDate = atom<string | null>('token-usage.selected-date', null)
const dayDetail = atom<DayDetailResult | null>('token-usage.day-detail', null)
const backupText = atom('token-usage.backup-text', '')
const backupPreview = atom<BackupPreview | null>('token-usage.backup-preview', null)
const installConfirmed = atom('token-usage.install-confirmed', false)
const error = atom<string | null>('token-usage.error', null)

async function refreshData(): Promise<void> {
  try {
    const requestedFilters = read(filters)
    const [nextState, nextOverview, nextWorkspace, nextSettings] = await Promise.all([
      plugin.request('usage.state'),
      plugin.request('usage.overview', requestedFilters),
      plugin.request('usage.workspace', {}),
      plugin.request('usage.settings.get')
    ])
    set(state, nextState); set(overview, nextOverview); set(workspace, nextWorkspace); set(settings, nextSettings); set(error, null)
    const date = read(selectedDate)
    if (date) await loadDay(date)
  } catch (cause) {
    set(error, cause instanceof Error ? cause.message : String(cause))
  } finally {
    set(loading, false)
  }
}

async function loadDay(date: string): Promise<void> {
  set(selectedDate, date)
  try {
    set(dayDetail, await plugin.request('usage.day', { date }))
  } catch (cause) {
    set(error, cause instanceof Error ? cause.message : String(cause))
  }
}

async function action(call: () => Promise<unknown>): Promise<void> {
  try { await call(); await refreshData() } catch (cause) { set(error, cause instanceof Error ? cause.message : String(cause)) }
}

function updateFilters(patch: Partial<UsageFilters>): void {
  set(filters, { ...read(filters), ...patch })
  void refreshData()
}

export function setup(): void {
  plugin.on('usage.changed', () => void refreshData())
  void refreshData()
}

function localeFor(currentSettings: RuntimeSettings | null) {
  const environment = (globalThis as { navigator?: { language?: string } }).navigator?.language
  return resolveLocale(currentSettings?.language ?? 'auto', environment)
}

function x(english: string, japanese: string): string {
  return localeFor(read(settings)) === 'ja' ? japanese : english
}

function App() {
  if (read(loading)) return <Spinner label={x('Loading Token Usage', 'Token Usageを読み込み中')} />
  const currentState = read(state)
  const data = read(overview)
  const currentSettings = read(settings)
  if (!currentState || !data || !currentSettings) return <EmptyState title={x('Token Usage unavailable', 'Token Usageを利用できません')} description={read(error) ?? x('The worker did not answer.', 'ワーカーから応答がありません。')} />
  const locale = localeFor(currentSettings)
  const t = (key: MessageKey): string => translate(locale, key)
  const failure = read(error)
  const tone = currentState.state === 'error' || currentState.state === 'incompatible' ? 'danger' : data.quality.coverage === 'observed' ? 'success' : 'warning'
  return <Stack gap="md">
    <Row justify="between" align="center"><Heading level={1}>Token Usage</Heading><Row gap="sm"><Badge tone={tone}>{currentState.state}</Badge><Badge>{`rev ${data.revision}`}</Badge></Row></Row>
    {failure ? <Callout tone="danger" title={t('error')}>{failure}</Callout> : null}
    {currentState.lastError ? <Callout tone="danger" title={x('Last collection error', '前回の収集エラー')}>{currentState.lastError}</Callout> : null}
    {!currentState.collectionConsented ? <ConsentCard state={currentState} t={t} /> : null}
    {currentState.collectionConsented && (currentState.cli.status === 'notFound' || currentState.cli.status === 'incompatible') ? <InstallCard state={currentState} t={t} /> : null}
    <Tabs label={x('Token Usage sections', 'Token Usageセクション')} defaultValue="overview">
      <Tab value="overview" label={t('overview')}><OverviewTab data={data} state={currentState} t={t} settings={currentSettings} /></Tab>
      <Tab value="activity" label={t('activity')}><ActivityTab data={data} t={t} /></Tab>
      <Tab value="models" label={t('models')}><ModelsTab data={data} t={t} /></Tab>
      <Tab value="workspace" label={t('workspace')}><WorkspaceTab data={read(workspace)} t={t} /></Tab>
      <Tab value="settings" label={t('settings')}><SettingsTab data={data} state={currentState} settings={currentSettings} t={t} /></Tab>
    </Tabs>
  </Stack>
}

function ConsentCard({ state, t }: { state: PluginStateResult; t: (key: MessageKey) => string }) {
  return <Card title={t('enableTitle')} description={t('enableBody')}>
    <Row wrap>
      <Button variant="solid" onPress={() => void action(() => plugin.request('usage.enableCollection'))}>{t('enableButton')}</Button>
      <Text muted size="sm">{`CLI: ${state.cli.status} · supported ${state.cli.supportedVersion}`}</Text>
    </Row>
  </Card>
}

function InstallCard({ state, t }: { state: PluginStateResult; t: (key: MessageKey) => string }) {
  return <Card title={x('Tokscale CLI', 'Tokscale CLI')} description={t('installRequired')}>
    <Stack gap="sm">
      <KeyValue items={[
        { label: x('Status', '状態'), value: state.cli.status, tone: state.cli.status === 'incompatible' ? 'danger' : 'warning' },
        { label: x('Version', '版'), value: state.cli.version ?? '—' },
        { label: x('Required', '必要版'), value: state.cli.supportedVersion },
        { label: x('Source', '取得元'), value: state.cli.installSource, code: true }
      ]} />
      <Checkbox label={x('I approve a one-time npm installation into the plugin-managed directory', 'プラグイン管理領域への一度限りのnpmインストールを承認します')} checked={read(installConfirmed)} onChange={(value) => set(installConfirmed, value)} />
      <Row><Button variant="solid" disabled={!read(installConfirmed)} onPress={() => void action(() => plugin.request('usage.installCli', { confirm: true }))}>{t('installButton')}</Button></Row>
    </Stack>
  </Card>
}

function OverviewTab({ data, state, settings, t }: { data: OverviewResult; state: PluginStateResult; settings: RuntimeSettings; t: (key: MessageKey) => string }) {
  const cost = settings.currency === 'JPY' ? formatJpy(data.cost.jpy) : formatUsd(data.cost.usd)
  return <Stack gap="md">
    <Card title={x('Totals', '合計')} description={`${data.quality.coverage} coverage · oldest ${data.quality.oldestObservedDay ?? '—'} · timezone ${data.timezone}`}>
      <KeyValue items={[
        { label: t('allTime'), value: formatCount(data.totals.all.total) },
        { label: t('today'), value: formatCount(data.totals.today.total) },
        { label: t('week'), value: formatCount(data.totals.week.total) },
        { label: t('month'), value: formatCount(data.totals.month.total) },
        { label: `Selected ${data.range}`, value: formatCount(data.totals.range.total) },
        { label: t('estimatedCost'), value: cost, tone: data.cost.priceStatus === 'known' ? 'success' : 'warning' },
        { label: 'USD reference', value: formatUsd(data.cost.usd) },
        { label: x('FX rate', '為替レート'), value: data.cost.fxRate ? `${data.cost.fxRate} (${data.cost.fxObservedAt ?? x('unknown time', '時刻不明')})` : '—' }
      ]} />
    </Card>
    <Card title={t('breakdown')} description={x('Missing buckets are unknown, not zero. Cache and reasoning buckets are never double-counted into totals.', '欠損バケットは0ではなく不明です。CacheとReasoningは合計へ二重計上しません。')}>
      <KeyValue items={[
        { label: x('Input', '入力'), value: formatCount(data.tokenBreakdown.input) },
        { label: x('Output', '出力'), value: formatCount(data.tokenBreakdown.output) },
        { label: x('Cache read', 'キャッシュ読込'), value: formatCount(data.tokenBreakdown.cacheRead) },
        { label: x('Cache write', 'キャッシュ書込'), value: formatCount(data.tokenBreakdown.cacheWrite) },
        { label: x('Reasoning', '推論'), value: formatCount(data.tokenBreakdown.reasoning) },
        { label: x('Total', '合計'), value: formatCount(data.tokenBreakdown.total) }
      ]} />
    </Card>
    <Card title={t('records')}>
      <KeyValue items={[
        { label: t('currentStreak'), value: `${data.records.currentStreakDays} days${data.records.currentStreakCertain ? '' : ' (uncertain)'}` },
        { label: t('longestStreak'), value: `${data.records.longestStreakDays} days${data.records.longestStreakCertain ? '' : ' (uncertain)'}` },
        { label: x('Max day', '最大日'), value: data.records.maxDay ? `${data.records.maxDay.date} · ${formatCount(data.records.maxDay.total)}` : '—' },
        { label: t('activeDays'), value: data.records.activeDays },
        { label: `${t('average')} / measured day`, value: formatCount(data.records.averagePerMeasuredDay) },
        { label: `${t('average')} / active day`, value: formatCount(data.records.averagePerActiveDay) }
      ]} />
    </Card>
    <QualityCard data={data} state={state} t={t} />
  </Stack>
}

function QualityCard({ data, state, t }: { data: OverviewResult; state: PluginStateResult; t: (key: MessageKey) => string }) {
  return <Card title={t('quality')} description={`${data.quality.issueCount} recorded coverage issues · last success ${state.lastSuccessAt ?? 'never'}`}>
    <Stack gap="sm">
      <KeyValue items={[
        { label: x('Exact canonical totals', '正準合計は正確'), value: data.quality.exactTotals },
        { label: x('Coverage', 'カバレッジ'), value: data.quality.coverage, tone: data.quality.coverage === 'observed' ? 'success' : data.quality.coverage === 'conflict' ? 'danger' : 'warning' },
        { label: x('Data directory', 'データ保存先'), value: state.dataPath, code: true },
        { label: x('Scheduler', 'スケジューラ'), value: state.scheduler.running ? `every ${state.scheduler.refreshMinutes} min` : 'stopped' }
      ]} />
      {data.quality.messages.length ? <List label={x('Coverage issues', 'カバレッジ問題')}>{data.quality.messages.map((message, index) => <ListItem key={index} title={message} />)}</List> : <Text muted size="sm">{x('No coverage issues recorded.', '記録されたカバレッジ問題はありません。')}</Text>}
    </Stack>
  </Card>
}

function ActivityTab({ data, t }: { data: OverviewResult; t: (key: MessageKey) => string }) {
  const detail = read(dayDetail)
  const selected = read(selectedDate)
  const rows = [...data.heatmap].reverse().map((day) => ({
    key: day.date,
    cells: {
      date: day.date,
      total: day.total === null ? '—' : formatCount(day.total),
      exactTotal: day.total ?? '—',
      level: '●'.repeat(day.level) || '—',
      state: day.state,
      dominant: day.dominantFamily ?? '—'
    },
    disabled: day.state === 'future'
  }))
  return <Stack gap="md">
    <Card title={x('Heatmap', 'ヒートマップ')} description={t('heatmapColorLimited')}>
      <Table
        label={x('Daily token usage heatmap', '日次トークン使用量ヒートマップ')}
        columns={[
          { key: 'date', label: t('date'), width: 'sm' },
          { key: 'total', label: x('Tokens', 'トークン'), align: 'end' },
          { key: 'exactTotal', label: x('Exact', '正確な値'), align: 'end', hideBelow: 'md' },
          { key: 'level', label: x('Level', 'レベル') },
          { key: 'state', label: x('State', '状態') },
          { key: 'dominant', label: x('Dominant model', '支配的モデル'), hideBelow: 'sm' }
        ]}
        rows={rows}
        emptyText={t('noData')}
        maxHeight="md"
        onRowAction={(row) => void loadDay(row.key)}
      />
      <Text muted size="sm">{x('Legend: level 1–4 uses positive-day quartiles. Zero, unknown, future and conflict are distinct states; select a row for the day detail.', '凡例: レベル1–4は正の使用日の四分位です。0・不明・未来・競合は区別されます。行を選択すると日付詳細を表示します。')}</Text>
    </Card>
    {selected && detail?.date === selected ? <DayDetailCard detail={detail} t={t} /> : <EmptyState title={t('day')} description={x('Select a heatmap row to inspect a date.', '日付を調べるにはヒートマップ行を選択してください。')} />}
  </Stack>
}

function DayDetailCard({ detail, t }: { detail: DayDetailResult; t: (key: MessageKey) => string }) {
  return <Card title={`${t('day')} ${detail.date}`} description={`${detail.quality.coverage} coverage · revision ${detail.revision}`}>
    <Stack gap="md">
      <KeyValue items={[
        { label: x('Total', '合計'), value: formatCount(detail.total.total) },
        { label: x('Input', '入力'), value: formatCount(detail.total.input) },
        { label: x('Output', '出力'), value: formatCount(detail.total.output) },
        { label: x('Cache read', 'キャッシュ読込'), value: formatCount(detail.total.cacheRead) },
        { label: x('Cache write', 'キャッシュ書込'), value: formatCount(detail.total.cacheWrite) },
        { label: x('Reasoning', '推論'), value: formatCount(detail.total.reasoning) },
        { label: x('Cost', 'コスト'), value: formatUsd(detail.total.costUsd) },
        { label: x('Uncertain rows', '不確かな行'), value: detail.facts.filter((fact) => fact.coverage !== 'observed').length }
      ]} />
      <Table label={x('Day model breakdown', '日次モデル内訳')} columns={[
        { key: 'model', label: x('Model', 'モデル') }, { key: 'client', label: x('Agent', 'エージェント') }, { key: 'total', label: x('Tokens', 'トークン'), align: 'end' }, { key: 'coverage', label: x('Coverage', 'カバレッジ') }
      ]} rows={detail.models.map((model, index) => ({ key: `${index}`, cells: { model: model.modelId ?? model.family, client: model.client ?? '—', total: formatCount(model.total), coverage: model.coverage } }))} emptyText={t('noData')} maxHeight="sm" />
      <Table label={x('Raw day facts', '日次ファクト')} columns={[
        { key: 'client', label: x('Agent', 'エージェント') }, { key: 'model', label: 'Model ID' }, { key: 'total', label: x('Exact tokens', '正確なトークン数'), align: 'end' }, { key: 'coverage', label: x('Coverage', 'カバレッジ') }, { key: 'provenance', label: x('Provenance', 'プロベナンス'), hideBelow: 'md' }
      ]} rows={detail.facts.map((fact, index) => ({ key: `${index}`, cells: { client: fact.client, model: fact.modelId ?? '—', total: fact.total ?? '—', coverage: fact.coverage, provenance: fact.provenanceId } }))} emptyText={t('noData')} maxHeight="sm" />
    </Stack>
  </Card>
}

function ModelsTab({ data, t }: { data: OverviewResult; t: (key: MessageKey) => string }) {
  const byProvider = new Map<string, Map<string, typeof data.models>>()
  for (const model of data.models) {
    const provider = model.provider ?? x('unknown provider', '不明なprovider')
    if (!byProvider.has(provider)) byProvider.set(provider, new Map())
    const families = byProvider.get(provider)!
    if (!families.has(model.family)) families.set(model.family, [])
    families.get(model.family)!.push(model)
  }
  const tree = [...byProvider.entries()].map(([provider, families]) => ({
    key: `provider:${provider}`,
    label: provider,
    children: [...families.entries()].map(([family, models]) => ({
      key: `family:${provider}:${family}`,
      label: family,
      description: `${models.length} model rows`,
      children: models.map((model, index) => ({
        key: `model:${provider}:${family}:${index}`,
        label: model.modelId ?? x('unknown model', '不明なモデル'),
        description: `${model.client ?? x('unknown agent', '不明なエージェント')} · ${formatCount(model.total)} · ${formatUsd(model.costUsd)} · ${model.coverage}`
      }))
    }))
  }))
  return <Stack gap="md">
    <Card title={t('topModels')} description={x('Provider → Family → Model. Unknown identifiers are preserved rather than renamed.', 'Provider → Family → Model。未知の識別子は改名せず保持します。')}>
      {tree.length ? <Tree label="Model hierarchy" items={tree} defaultExpanded={tree.slice(0, 2).map((item) => item.key)} maxHeight="md" /> : <EmptyState title={t('noData')} />}
    </Card>
    <Card title={t('agents')}>
      <Table label={x('Agent totals', 'エージェント別合計')} columns={[
        { key: 'client', label: x('Agent', 'エージェント') }, { key: 'total', label: x('Tokens', 'トークン'), align: 'end' }, { key: 'cost', label: x('Cost', 'コスト'), align: 'end' }, { key: 'messages', label: x('Messages', 'メッセージ'), align: 'end' }
      ]} rows={data.clients.map((client) => ({ key: client.client, cells: { client: client.client, total: formatCount(client.total), cost: formatUsd(client.costUsd), messages: client.messages } }))} emptyText={t('noData')} maxHeight="sm" />
    </Card>
  </Stack>
}

function WorkspaceTab({ data, t }: { data: WorkspaceResult | null; t: (key: MessageKey) => string }) {
  if (!data) return <EmptyState title={t('workspace')} description={x('Workspace data is unavailable.', 'Workspaceデータを利用できません。')} />
  return <Stack gap="md">
    {data.limitation ? <Callout tone="warning" title={t('limitations')}>{data.limitation}</Callout> : null}
    <Card title={t('workspace')} description={`${data.workspace?.path ?? x('No focused workspace', 'フォーカス中のWorkspaceなし')} · ${data.scope} scope`}>
      <KeyValue items={[
        { label: 'Workspace', value: data.workspace?.name ?? '—' },
        { label: x('Tokens', 'トークン'), value: formatCount(data.total.total) },
        { label: x('Input', '入力'), value: formatCount(data.total.input) },
        { label: x('Output', '出力'), value: formatCount(data.total.output) },
        { label: x('Cost', 'コスト'), value: formatUsd(data.total.costUsd) },
        { label: x('Rows', '行'), value: data.rows.length },
        { label: x('Unknown rows', '不明行'), value: data.unknownRows.length, tone: data.unknownRows.length ? 'warning' : 'success' }
      ]} />
    </Card>
    <Card title={x('Workspace rows', 'Workspace行')}>
      <Table label={x('Workspace usage rows', 'Workspace使用行')} columns={[
        { key: 'workspace', label: 'Workspace' }, { key: 'client', label: x('Agent', 'エージェント') }, { key: 'model', label: x('Model', 'モデル') }, { key: 'total', label: x('Tokens', 'トークン'), align: 'end' }, { key: 'cost', label: x('Cost', 'コスト'), align: 'end' }
      ]} rows={data.rows.map((row, index) => ({ key: `${index}`, cells: { workspace: row.workspaceLabel ?? row.workspaceKey ?? '—', client: row.client ?? '—', model: row.modelId ?? '—', total: formatCount(row.total), cost: formatUsd(row.estimatedUsd) } }))} emptyText={t('noData')} maxHeight="md" />
    </Card>
    <Card title={x('Unattributed rows', '帰属不明行')} description={x('Rows whose workspace cannot be established remain separate and are never assigned to the focused workspace.', 'Workspaceを確定できない行は分離し、フォーカス中のWorkspaceへ割り当てません。')}>
      <Table label={x('Unknown workspace rows', '不明Workspace行')} columns={[
        { key: 'workspace', label: x('Reported workspace', '報告されたWorkspace') }, { key: 'client', label: x('Agent', 'エージェント') }, { key: 'total', label: x('Tokens', 'トークン'), align: 'end' }
      ]} rows={data.unknownRows.map((row, index) => ({ key: `${index}`, cells: { workspace: row.workspaceLabel ?? row.workspaceKey ?? '—', client: row.client ?? '—', total: formatCount(row.total) } }))} emptyText={x('No unknown rows', '不明行なし')} maxHeight="sm" />
    </Card>
  </Stack>
}

function SettingsTab({ data, state, settings, t }: { data: OverviewResult; state: PluginStateResult; settings: RuntimeSettings; t: (key: MessageKey) => string }) {
  const preview = read(backupPreview)
  const setSetting = (patch: Partial<RuntimeSettings>) => void action(() => plugin.request('usage.settings.set', patch))
  const currentFilters = read(filters)
  return <Stack gap="md">
    <Card title={x('Collection and display', '収集と表示')}>
      <Stack gap="sm">
        <Select label={x('Refresh interval', '更新間隔')} value={String(settings.refreshMinutes)} options={[1, 5, 15, 30, 60, 720, 1440].map((minutes) => ({ value: String(minutes), label: minutes === 1 ? x('1 minute', '1分') : `${minutes} minutes` }))} onChange={(value) => setSetting({ refreshMinutes: Number(value) as RuntimeSettings['refreshMinutes'] })} />
        <Select label={x('Currency', '通貨')} value={settings.currency} options={[{ value: 'USD', label: 'USD' }, { value: 'JPY', label: 'JPY' }]} onChange={(value) => setSetting({ currency: value as 'USD' | 'JPY' })} />
        <Select label={x('Heatmap color mode', 'ヒートマップ配色')} value={settings.colorMode} options={[{ value: 'green', label: x('GitHub-style green', 'GitHub風の緑') }, { value: 'model', label: x('Model color', 'モデル色') }]} onChange={(value) => setSetting({ colorMode: value as 'green' | 'model' })} />
        <Select label={x('Workspace rollup', 'Workspace集約')} value={settings.workspaceScope} options={[{ value: 'worktree', label: x('Worktree', 'Worktree') }, { value: 'repository', label: x('Repository', 'リポジトリ') }]} onChange={(value) => setSetting({ workspaceScope: value as 'worktree' | 'repository' })} />
        <Select label={x('Language', '言語')} value={settings.language} options={[{ value: 'auto', label: 'Auto' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }]} onChange={(value) => setSetting({ language: value as RuntimeSettings['language'] })} />
        <Select label={x('Status metric', 'ステータス項目')} value={settings.statusMetric} options={['today', 'week', 'month', 'all', 'cost'].map((value) => ({ value, label: value }))} onChange={(value) => setSetting({ statusMetric: value as RuntimeSettings['statusMetric'] })} />
        <Switch label={x('Show status bar item', 'ステータスバー項目を表示')} checked={settings.showStatusBar} onChange={(checked) => setSetting({ showStatusBar: checked })} />
        <Input label={x('Tokscale CLI path', 'Tokscale CLIパス')} value={settings.cliPath} placeholder="tokscale" maxLength={1024} onSubmit={(value) => setSetting({ cliPath: value })} />
      </Stack>
    </Card>
    <Card title={x('Dashboard filters', 'ダッシュボード絞り込み')}>
      <Stack gap="sm">
        <Select label={x('Range', '期間')} value={currentFilters.range ?? '365d'} options={['30d', '90d', '365d', 'year', 'all'].map((value) => ({ value, label: value }))} onChange={(value) => updateFilters({ range: value as UsageFilters['range'] })} />
        <Select label={x('Agent filter', 'エージェント絞り込み')} value={currentFilters.client ?? ''} options={[{ value: '', label: x('All agents', '全エージェント') }, ...data.clients.map((client) => ({ value: client.client, label: client.client }))]} onChange={(value) => updateFilters({ client: value || undefined })} />
        <Select label={x('Model filter', 'モデル絞り込み')} value={currentFilters.model ?? ''} options={[{ value: '', label: x('All models', '全モデル') }, ...[...new Set(data.models.map((model) => model.modelId).filter((value): value is string => value !== null))].map((value) => ({ value, label: value }))]} onChange={(value) => updateFilters({ model: value || undefined })} />
      </Stack>
    </Card>
    <Card title={t('backup')} description={x('Restore validates size, JSON shape, schema, checksum, manifest and host before replacement. Current data remains intact when validation fails.', '復元は置換前にサイズ・JSON・スキーマ・checksum・manifest・hostを検証します。検証失敗時は現在のデータを維持します。')}>
      <Stack gap="sm">
        <Row wrap>
          <Button icon="download" onPress={() => void action(async () => {
            const backup = await plugin.request('usage.backup.export')
            await files.saveAs({ suggestedName: backup.suggestedName, mimeType: 'application/json', data: backup.json })
          })}>{t('exportBackup')}</Button>
          <Button icon="refresh" onPress={() => void action(() => plugin.request('usage.refresh', { reason: 'panel' }))}>{t('refresh')}</Button>
          <Button tone="danger" onPress={() => void action(() => plugin.request('usage.disableCollection'))}>Disable</Button>
        </Row>
        <Textarea label={t('restorePlaceholder')} rows={5} value={read(backupText)} onChange={(value) => set(backupText, value)} />
        <Row wrap>
          <Button onPress={() => void action(async () => {
            const result = await plugin.request('usage.backup.preview', { json: read(backupText) })
            set(backupPreview, result)
            if (!result.valid) throw new Error(result.error ?? 'invalid backup')
          })}>Preview restore</Button>
          <Button tone="danger" disabled={!preview?.valid} onPress={() => void action(() => plugin.request('usage.backup.restore', { json: read(backupText), confirm: true }))}>{t('restoreBackup')}</Button>
        </Row>
        {preview ? <KeyValue items={[
          { label: x('Valid', '有効'), value: preview.valid, tone: preview.valid ? 'success' : 'danger' },
          { label: x('Schema', 'スキーマ'), value: preview.schemaVersion ?? '—' },
          { label: x('Created', '作成日時'), value: preview.createdAt ?? '—' },
          { label: x('Revision', 'リビジョン'), value: preview.revision ?? '—' },
          { label: x('Facts', 'ファクト'), value: preview.factCount ?? '—' },
          { label: x('Projections', '投影'), value: preview.projectionCount ?? '—' },
          { label: x('Error', 'エラー'), value: preview.error ?? '—', tone: preview.error ? 'danger' : 'neutral' }
        ]} /> : null}
      </Stack>
    </Card>
    <Card title={t('thirdParty')} description="Available offline; normal dashboard surfaces do not carry promotional upstream branding.">
      <Markdown content={`Token Usage is an independent, unofficial plugin. It executes Tokscale CLI as an external local aggregation engine and does not reuse Tokscale's web application, logo, or branding.\n\n- Tokscale CLI: MIT, Copyright (c) 2025 Junho Yeo. Pinned contract version: ${state.cli.supportedVersion}.\n- Token Usage plugin: MIT, Copyright (c) 2026 pippirium. See LICENSE in the source repository.\n- Tokscale web frontend code (AGPL-3.0), compiled frontend data (CC BY 4.0), and logos are not redistributed.\n\nSee LICENSE and THIRD_PARTY_NOTICES.md in the source repository.`} />
    </Card>
    <Card title={t('limitations')}>
      <List>{state.limitations.map((limitation, index) => <ListItem key={index} title={limitation} />)}</List>
      <Separator />
      <Text muted size="sm">{t('statusClickUnsupported')}</Text>
    </Card>
  </Stack>
}

export default App
mount(App)
