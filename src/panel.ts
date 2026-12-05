import './protocol'
import type { BackupPreview, DayDetailResult, HeatmapDay, OverviewResult, PluginStateResult, UsageFilters, WorkspaceResult } from './shared/model'
import { formatCount, formatJpy, formatUsd } from './shared/count'
import { resolveLocale, translate, type Locale, type MessageKey } from './shared/i18n'
import { buildHeatmapGrid, familyLevelColor, type HeatmapCell } from './shared/heatmap'
import type { RuntimeSettings } from './worker/service'

type Child = Node | string | number | null | undefined | false

function h(tag: string, attrs: Record<string, unknown> = {}, ...children: Child[]): HTMLElement {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') {
      element.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
    } else if (key === 'className') {
      element.setAttribute('class', String(value))
    } else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value as Record<string, string>)) element.dataset[dataKey] = dataValue
    } else if (key in element && !key.includes('-') && key !== 'list' && key !== 'type' && key !== 'width' && key !== 'rows') {
      try { (element as unknown as Record<string, unknown>)[key] = value } catch { element.setAttribute(key, String(value)) }
    } else {
      element.setAttribute(key, value === true ? '' : String(value))
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue
    element.append(child as Node | string)
  }
  return element
}

function clear(element: HTMLElement): void {
  while (element.firstChild) element.removeChild(element.firstChild)
}

interface PanelStore {
  loading: boolean
  state: PluginStateResult | null
  overview: OverviewResult | null
  workspace: WorkspaceResult | null
  settings: RuntimeSettings | null
  filters: UsageFilters
  selectedDate: string | null
  dayDetail: DayDetailResult | null
  backupText: string
  backupPreview: BackupPreview | null
  installConfirmed: boolean
  restoreConfirmed: boolean
  error: string | null
  activeTab: 'overview' | 'activity' | 'models' | 'workspace' | 'settings'
}

let heatmapScrolledToEnd = false

const store: PanelStore = {
  loading: true,
  state: null,
  overview: null,
  workspace: null,
  settings: null,
  filters: { range: '365d' },
  selectedDate: null,
  dayDetail: null,
  backupText: '',
  backupPreview: null,
  installConfirmed: false,
  restoreConfirmed: false,
  error: null,
  activeTab: 'overview'
}

function x(english: string, japanese: string): string {
  return locale() === 'ja' ? japanese : english
}

function locale(): Locale {
  return resolveLocale(store.settings?.language ?? 'auto', orca.locale)
}

function t(key: MessageKey): string {
  return translate(locale(), key)
}

function scheme(): 'light' | 'dark' {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

async function refreshData(): Promise<void> {
  try {
    const [nextState, nextOverview, nextWorkspace, nextSettings] = await Promise.all([
      orca.plugin.request('usage.state'),
      orca.plugin.request('usage.overview', store.filters),
      orca.plugin.request('usage.workspace', {}),
      orca.plugin.request('usage.settings.get')
    ])
    store.state = nextState
    store.overview = nextOverview
    store.workspace = nextWorkspace
    store.settings = nextSettings
    store.error = null
    if (store.selectedDate) await loadDay(store.selectedDate, false)
  } catch (cause) {
    store.error = cause instanceof Error ? cause.message : String(cause)
  } finally {
    store.loading = false
  }
  render()
}

async function loadDay(date: string, repaint = true): Promise<void> {
  store.selectedDate = date
  try {
    store.dayDetail = await orca.plugin.request('usage.day', { date })
  } catch (cause) {
    store.error = cause instanceof Error ? cause.message : String(cause)
  }
  if (repaint) render()
}

async function action(call: () => Promise<unknown>): Promise<void> {
  try {
    await call()
    await refreshData()
  } catch (cause) {
    store.error = cause instanceof Error ? cause.message : String(cause)
    render()
  }
}

function updateFilters(patch: Partial<UsageFilters>): void {
  store.filters = { ...store.filters, ...patch }
  void refreshData()
}

/* ---------- small building blocks ---------- */

function badge(text: string, tone?: 'success' | 'warning' | 'danger'): HTMLElement {
  return h('span', { className: `badge${tone ? ` ${tone}` : ''}` }, text)
}

function card(title: string, description: string | null, ...children: Child[]): HTMLElement {
  return h('section', { className: 'card' },
    h('h2', {}, title),
    description ? h('div', { className: 'card-desc muted small wrap-anywhere' }, description) : null,
    ...children)
}

function kv(items: { label: string; value: unknown; tone?: 'success' | 'warning' | 'danger'; code?: boolean }[]): HTMLElement {
  return h('dl', { className: 'kv' },
    ...items.flatMap((item) => [
      h('dt', {}, item.label),
      h('dd', { className: item.code ? 'mono' : '' }, item.tone ? badge(String(item.value ?? '—'), item.tone) : String(item.value ?? '—'))
    ]))
}

function dataTable(label: string, columns: { key: string; label: string; num?: boolean }[], rows: Record<string, unknown>[], emptyText: string): HTMLElement {
  if (rows.length === 0) return h('div', { className: 'empty small' }, emptyText)
  return h('div', { className: 'tablewrap' },
    h('table', { className: 'data', 'aria-label': label },
      h('thead', {}, h('tr', {}, ...columns.map((column) => h('th', { className: column.num ? 'num' : '' }, column.label)))),
      h('tbody', {}, ...rows.map((row) => h('tr', {}, ...columns.map((column) => h('td', { className: column.num ? 'num' : '' }, String(row[column.key] ?? '—'))))))))
}

function callout(tone: 'danger' | 'warning', title: string, body: string): HTMLElement {
  return h('div', { className: `callout ${tone}`, role: 'alert' },
    h('div', { className: 'callout-title' }, title),
    h('div', { className: 'small wrap-anywhere' }, body))
}

function emptyState(title: string, description?: string): HTMLElement {
  return h('div', { className: 'empty' }, h('div', {}, title), description ? h('div', { className: 'small muted' }, description) : null)
}

function selectField(label: string, value: string, options: { value: string; label: string }[], onChange: (value: string) => void): HTMLElement {
  const select = h('select', { onchange: (event: Event) => onChange((event.target as HTMLSelectElement).value) }) as HTMLSelectElement
  for (const option of options) {
    select.append(h('option', { value: option.value, selected: option.value === value }, option.label))
  }
  return h('label', { className: 'field' }, h('span', {}, label), select)
}

/* ---------- heatmap ---------- */

const MONTH_NAMES: Record<Locale, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ja: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
}

function cellTooltip(cell: HeatmapCell): string {
  if (!cell.date) return ''
  if (cell.state === 'future') return `${cell.date} — ${t('future')}`
  if (cell.state === 'unknown') return `${cell.date} — ${t('unknown')}`
  if (cell.state === 'conflict') return `${cell.date} — conflict`
  const total = cell.total === null ? '—' : formatCount(cell.total)
  return `${cell.date}: ${total} tokens${cell.dominantFamily ? ` · ${cell.dominantFamily}` : ''}`
}

function heatmapCellElement(cell: HeatmapCell, colorMode: string): HTMLElement {
  const classes = ['hm-cell']
  if (cell.date && cell.state !== 'empty') classes.push(`state-${cell.state}`)
  if (cell.state === 'empty') classes.push('state-empty')
  if (cell.state === 'positive') classes.push(`level-${cell.level}`)
  const attrs: Record<string, unknown> = {
    className: classes.join(' '),
    type: 'button',
    dataset: { date: cell.date ?? '' }
  }
  if (!cell.date || cell.state === 'future' || cell.state === 'empty') {
    attrs.disabled = true
    if (cell.date) attrs.title = cellTooltip(cell)
  } else {
    attrs.title = cellTooltip(cell)
    attrs['aria-label'] = cellTooltip(cell)
    attrs.onclick = () => { void loadDay(cell.date!) }
    if (store.selectedDate === cell.date) attrs.dataset = { date: cell.date!, selected: 'true' }
  }
  if (cell.state === 'positive' && colorMode === 'model' && cell.dominantFamily && cell.level >= 1) {
    classes.push('custom-color')
    attrs.className = classes.join(' ')
    attrs.style = `--hm-custom: ${familyLevelColor(cell.dominantFamily, cell.level as 1 | 2 | 3 | 4, scheme())}`
  }
  return h('button', attrs)
}

function heatmapElement(days: HeatmapDay[], colorMode: string): HTMLElement {
  const grid = buildHeatmapGrid(days)
  if (grid.weeks.length === 0) return emptyState(t('noData'))
  const cellSize = 16 // 13px cell + 3px gap
  const months = h('div', { className: 'hm-months' })
  for (const label of grid.monthLabels) {
    months.append(h('span', { style: `left: ${label.weekIndex * cellSize}px` }, MONTH_NAMES[locale()][label.month - 1]))
  }
  const weeks = h('div', { className: 'hm-weeks', role: 'group', 'aria-label': x('Daily token usage heatmap', '日次トークン使用量ヒートマップ') })
  for (const column of grid.weeks) {
    weeks.append(h('div', { className: 'hm-week' }, ...column.map((cell) => heatmapCellElement(cell, colorMode))))
  }
  const dowLabels = h('div', { className: 'hm-dow-labels', 'aria-hidden': 'true' },
    h('span', {}, ''), h('span', {}, x('Mon', '月')), h('span', {}, ''), h('span', {}, x('Wed', '水')), h('span', {}, ''), h('span', {}, x('Fri', '金')), h('span', {}, ''))
  const legendCell = (cls: string) => h('span', { className: `hm-cell ${cls}` })
  const legend = h('div', { className: 'hm-legend' },
    x('Less', '少'), legendCell('state-zero'), legendCell('level-1'), legendCell('level-2'), legendCell('level-3'), legendCell('level-4'), x('More', '多'),
    h('span', { className: 'sep' }, '·'),
    legendCell('state-unknown'), t('unknown'), legendCell('state-conflict'), 'conflict')
  return h('div', { className: 'hm-scroll' },
    h('div', { className: 'hm' }, dowLabels, h('div', { className: 'hm-main' }, months, weeks)),
    legend)
}

/* ---------- tabs ---------- */

function consentCard(state: PluginStateResult): HTMLElement {
  return card(t('enableTitle'), t('enableBody'),
    h('div', { className: 'row gap-sm' },
      h('button', { className: 'btn solid', type: 'button', onclick: () => void action(() => orca.plugin.request('usage.enableCollection')) }, t('enableButton')),
      h('span', { className: 'muted small' }, `CLI: ${state.cli.status} · supported ${state.cli.supportedVersion}`)))
}

function installCard(state: PluginStateResult): HTMLElement {
  return card('Tokscale CLI', t('installRequired'),
    h('div', { className: 'stack gap-sm' },
      kv([
        { label: x('Status', '状態'), value: state.cli.status, tone: state.cli.status === 'incompatible' ? 'danger' : 'warning' },
        { label: x('Version', '版'), value: state.cli.version ?? '—' },
        { label: x('Required', '必要版'), value: state.cli.supportedVersion },
        { label: x('Source', '取得元'), value: state.cli.installSource, code: true }
      ]),
      h('label', { className: 'check' },
        h('input', { type: 'checkbox', checked: store.installConfirmed, onchange: (event: Event) => { store.installConfirmed = (event.target as HTMLInputElement).checked; render() } }),
        x('I approve a one-time npm installation into the plugin-managed directory', 'プラグイン管理領域への一度限りのnpmインストールを承認します')),
      h('div', { className: 'row' },
        h('button', { className: 'btn solid', type: 'button', disabled: !store.installConfirmed, onclick: () => void action(() => orca.plugin.request('usage.installCli', { confirm: true })) }, t('installButton')))))
}

function overviewTab(data: OverviewResult, state: PluginStateResult, settings: RuntimeSettings): HTMLElement {
  const cost = settings.currency === 'JPY' ? formatJpy(data.cost.jpy) : formatUsd(data.cost.usd)
  return h('div', { className: 'stack gap-md' },
    card(x('Totals', '合計'), `${data.quality.coverage} coverage · oldest ${data.quality.oldestObservedDay ?? '—'} · timezone ${data.timezone}`,
      kv([
        { label: t('allTime'), value: formatCount(data.totals.all.total) },
        { label: t('today'), value: formatCount(data.totals.today.total) },
        { label: t('week'), value: formatCount(data.totals.week.total) },
        { label: t('month'), value: formatCount(data.totals.month.total) },
        { label: `Selected ${data.range}`, value: formatCount(data.totals.range.total) },
        { label: t('estimatedCost'), value: cost, tone: data.cost.priceStatus === 'known' ? 'success' : 'warning' },
        { label: 'USD reference', value: formatUsd(data.cost.usd) },
        { label: x('FX rate', '為替レート'), value: data.cost.fxRate ? `${data.cost.fxRate} (${data.cost.fxObservedAt ?? x('unknown time', '時刻不明')})` : '—' }
      ])),
    card(t('breakdown'), x('Missing buckets are unknown, not zero. Cache and reasoning buckets are never double-counted into totals.', '欠損バケットは0ではなく不明です。CacheとReasoningは合計へ二重計上しません。'),
      kv([
        { label: x('Input', '入力'), value: formatCount(data.tokenBreakdown.input) },
        { label: x('Output', '出力'), value: formatCount(data.tokenBreakdown.output) },
        { label: x('Cache read', 'キャッシュ読込'), value: formatCount(data.tokenBreakdown.cacheRead) },
        { label: x('Cache write', 'キャッシュ書込'), value: formatCount(data.tokenBreakdown.cacheWrite) },
        { label: x('Reasoning', '推論'), value: formatCount(data.tokenBreakdown.reasoning) },
        { label: x('Total', '合計'), value: formatCount(data.tokenBreakdown.total) }
      ])),
    card(t('records'), null,
      kv([
        { label: t('currentStreak'), value: `${data.records.currentStreakDays} days${data.records.currentStreakCertain ? '' : ' (uncertain)'}` },
        { label: t('longestStreak'), value: `${data.records.longestStreakDays} days${data.records.longestStreakCertain ? '' : ' (uncertain)'}` },
        { label: x('Max day', '最大日'), value: data.records.maxDay ? `${data.records.maxDay.date} · ${formatCount(data.records.maxDay.total)}` : '—' },
        { label: t('activeDays'), value: data.records.activeDays },
        { label: `${t('average')} / measured day`, value: formatCount(data.records.averagePerMeasuredDay) },
        { label: `${t('average')} / active day`, value: formatCount(data.records.averagePerActiveDay) }
      ])),
    qualityCard(data, state))
}

function qualityCard(data: OverviewResult, state: PluginStateResult): HTMLElement {
  return card(t('quality'), `${data.quality.issueCount} recorded coverage issues · last success ${state.lastSuccessAt ?? 'never'}`,
    h('div', { className: 'stack gap-sm' },
      kv([
        { label: x('Exact canonical totals', '正準合計の正確性'), value: data.quality.exactTotals ? 'exact' : 'partial', tone: data.quality.exactTotals ? 'success' : 'warning' },
        { label: x('Coverage', 'カバレッジ'), value: data.quality.coverage },
        { label: x('Collection state', '収集状態'), value: data.quality.state },
        { label: x('Data path', 'データパス'), value: state.dataPath, code: true }
      ]),
      data.quality.messages.length ? h('ul', { className: 'small muted' }, ...data.quality.messages.map((message) => h('li', {}, message))) : null))
}

function activityTab(data: OverviewResult, settings: RuntimeSettings): HTMLElement {
  const detail = store.dayDetail
  const selected = store.selectedDate
  return h('div', { className: 'stack gap-md' },
    card(x('Heatmap', 'ヒートマップ'),
      x('Positive days use quartile levels 1–4. Select a cell for the day detail; exact totals are in tooltips and the detail view.', '正の使用日は四分位レベル1–4です。セルを選ぶと日付詳細を表示します。正確な値はツールチップと詳細にあります。'),
      heatmapElement(data.heatmap, settings.colorMode)),
    selected && detail?.date === selected
      ? dayDetailCard(detail)
      : emptyState(t('day'), x('Select a heatmap cell to inspect a date.', '日付を調べるにはヒートマップのセルを選択してください。')))
}

function dayDetailCard(detail: DayDetailResult): HTMLElement {
  return card(`${t('day')} ${detail.date}`, null,
    h('div', { className: 'stack gap-md' },
      kv([
        { label: x('Total', '合計'), value: formatCount(detail.total.total) },
        { label: x('Input', '入力'), value: formatCount(detail.total.input) },
        { label: x('Output', '出力'), value: formatCount(detail.total.output) },
        { label: x('Cache', 'キャッシュ'), value: `${formatCount(detail.total.cacheRead)} / ${formatCount(detail.total.cacheWrite)}` },
        { label: x('Reasoning', '推論'), value: formatCount(detail.total.reasoning) },
        { label: x('Cost', 'コスト'), value: formatUsd(detail.total.costUsd) },
        { label: x('Uncertain rows', '不確かな行'), value: detail.facts.filter((fact) => fact.coverage !== 'observed').length }
      ]),
      h('h2', { className: 'small muted' }, x('Day model breakdown', '日次モデル内訳')),
      dataTable(x('Day model breakdown', '日次モデル内訳'),
        [
          { key: 'model', label: x('Model', 'モデル') },
          { key: 'client', label: x('Agent', 'エージェント') },
          { key: 'total', label: x('Tokens', 'トークン'), num: true },
          { key: 'coverage', label: x('Coverage', 'カバレッジ') }
        ],
        detail.models.map((model) => ({ model: model.modelId ?? model.family, client: model.client ?? '—', total: formatCount(model.total), coverage: model.coverage })),
        t('noData')),
      h('h2', { className: 'small muted' }, x('Raw day facts', '日次ファクト')),
      dataTable(x('Raw day facts', '日次ファクト'),
        [
          { key: 'client', label: x('Agent', 'エージェント') },
          { key: 'model', label: 'Model ID' },
          { key: 'total', label: x('Exact tokens', '正確なトークン数'), num: true },
          { key: 'coverage', label: x('Coverage', 'カバレッジ') },
          { key: 'provenance', label: x('Provenance', 'プロベナンス') }
        ],
        detail.facts.map((fact) => ({ client: fact.client, model: fact.modelId ?? '—', total: fact.total ?? '—', coverage: fact.coverage, provenance: fact.provenanceId })),
        t('noData'))))
}

function modelsTab(data: OverviewResult): HTMLElement {
  const byProvider = new Map<string, Map<string, typeof data.models>>()
  for (const model of data.models) {
    const provider = model.provider ?? x('unknown provider', '不明なprovider')
    if (!byProvider.has(provider)) byProvider.set(provider, new Map())
    const families = byProvider.get(provider)!
    if (!families.has(model.family)) families.set(model.family, [])
    families.get(model.family)!.push(model)
  }
  const treeNodes: HTMLElement[] = []
  let firstProvider = true
  for (const [provider, families] of byProvider) {
    const familyNodes: HTMLElement[] = []
    for (const [family, models] of families) {
      const leaves = models.map((model) => {
        const description = `${model.client ?? x('unknown agent', '不明なエージェント')} · ${formatCount(model.total)} · ${formatUsd(model.costUsd)} · ${model.coverage}`
        return h('div', { className: 'tree-leaf small' },
          `${model.modelId ?? x('unknown model', '不明なモデル')} `,
          h('span', { className: 'muted' }, description))
      })
      familyNodes.push(h('details', { className: 'tree', open: firstProvider },
        h('summary', {}, `${family} `, h('span', { className: 'muted small' }, `${models.length} model rows`)),
        h('div', {}, ...leaves)))
    }
    treeNodes.push(h('details', { className: 'tree', open: true },
      h('summary', {}, h('strong', {}, provider)),
      h('div', {}, ...familyNodes)))
    firstProvider = false
  }
  return h('div', { className: 'stack gap-md' },
    card(t('topModels'), x('Provider → Family → Model. Unknown identifiers are preserved rather than renamed.', 'Provider → Family → Model。未知の識別子は改名せず保持します。'),
      treeNodes.length ? h('div', {}, ...treeNodes) : emptyState(t('noData'))),
    card(t('agents'), null,
      dataTable(x('Agent totals', 'エージェント別合計'),
        [
          { key: 'client', label: x('Agent', 'エージェント') },
          { key: 'total', label: x('Tokens', 'トークン'), num: true },
          { key: 'cost', label: x('Cost', 'コスト'), num: true },
          { key: 'messages', label: x('Messages', 'メッセージ'), num: true }
        ],
        data.clients.map((client) => ({ client: client.client, total: formatCount(client.total), cost: formatUsd(client.costUsd), messages: client.messages })),
        t('noData'))))
}

function workspaceTab(data: WorkspaceResult | null): HTMLElement {
  if (!data) return emptyState(t('workspace'), x('Workspace data is unavailable.', 'Workspaceデータを利用できません。'))
  return h('div', { className: 'stack gap-md' },
    data.limitation ? callout('warning', t('limitations'), data.limitation) : null,
    card(t('workspace'), `${data.workspace?.path ?? x('No focused workspace', 'フォーカス中のWorkspaceなし')} · ${data.scope} scope`,
      kv([
        { label: 'Workspace', value: data.workspace?.name ?? '—' },
        { label: x('Tokens', 'トークン'), value: formatCount(data.total.total) },
        { label: x('Input', '入力'), value: formatCount(data.total.input) },
        { label: x('Output', '出力'), value: formatCount(data.total.output) },
        { label: x('Cost', 'コスト'), value: formatUsd(data.total.costUsd) },
        { label: x('Rows', '行'), value: data.rows.length },
        { label: x('Unknown rows', '不明行'), value: data.unknownRows.length, tone: data.unknownRows.length ? 'warning' : 'success' }
      ])),
    card(x('Workspace rows', 'Workspace行'), null,
      dataTable(x('Workspace usage rows', 'Workspace使用行'),
        [
          { key: 'workspace', label: 'Workspace' },
          { key: 'client', label: x('Agent', 'エージェント') },
          { key: 'model', label: x('Model', 'モデル') },
          { key: 'total', label: x('Tokens', 'トークン'), num: true },
          { key: 'cost', label: x('Cost', 'コスト'), num: true }
        ],
        data.rows.map((row) => ({ workspace: row.workspaceLabel ?? row.workspaceKey ?? '—', client: row.client ?? '—', model: row.modelId ?? '—', total: formatCount(row.total), cost: formatUsd(row.estimatedUsd) })),
        t('noData'))),
    card(x('Unattributed rows', '帰属不明行'), x('Rows whose workspace cannot be established remain separate and are never assigned to the focused workspace.', 'Workspaceを確定できない行は分離し、フォーカス中のWorkspaceへ割り当てません。'),
      dataTable(x('Unknown workspace rows', '不明Workspace行'),
        [
          { key: 'workspace', label: x('Reported workspace', '報告されたWorkspace') },
          { key: 'client', label: x('Agent', 'エージェント') },
          { key: 'total', label: x('Tokens', 'トークン'), num: true }
        ],
        data.unknownRows.map((row) => ({ workspace: row.workspaceLabel ?? row.workspaceKey ?? '—', client: row.client ?? '—', total: formatCount(row.total) })),
        x('No unknown rows', '不明行なし'))))
}

function settingsTab(data: OverviewResult, state: PluginStateResult, settings: RuntimeSettings): HTMLElement {
  const setSetting = (patch: Partial<RuntimeSettings>) => void action(() => orca.plugin.request('usage.settings.set', patch))
  const preview = store.backupPreview
  const textarea = h('textarea', {
    rows: 5,
    'aria-label': t('restorePlaceholder'),
    placeholder: t('restorePlaceholder'),
    dataset: { fk: 'backup-text' },
    oninput: (event: Event) => { store.backupText = (event.target as HTMLTextAreaElement).value }
  }) as HTMLTextAreaElement
  textarea.value = store.backupText
  return h('div', { className: 'stack gap-md' },
    card(x('Collection and display', '収集と表示'), null,
      h('div', { className: 'stack gap-sm' },
        selectField(x('Refresh interval', '更新間隔'), String(settings.refreshMinutes),
          [1, 5, 15, 30, 60, 720, 1440].map((minutes) => ({ value: String(minutes), label: minutes === 1 ? x('1 minute', '1分') : `${minutes} minutes` })),
          (value) => setSetting({ refreshMinutes: Number(value) as RuntimeSettings['refreshMinutes'] })),
        selectField(x('Currency', '通貨'), settings.currency,
          [{ value: 'USD', label: 'USD' }, { value: 'JPY', label: 'JPY' }],
          (value) => setSetting({ currency: value as 'USD' | 'JPY' })),
        selectField(x('Heatmap color mode', 'ヒートマップ配色'), settings.colorMode,
          [{ value: 'green', label: x('GitHub-style green', 'GitHub風の緑') }, { value: 'model', label: x('Model color', 'モデル色') }],
          (value) => setSetting({ colorMode: value as 'green' | 'model' })),
        selectField(x('Workspace rollup', 'Workspace集約'), settings.workspaceScope,
          [{ value: 'worktree', label: x('Worktree', 'Worktree') }, { value: 'repository', label: x('Repository', 'リポジトリ') }],
          (value) => setSetting({ workspaceScope: value as 'worktree' | 'repository' })),
        selectField(x('Language', '言語'), settings.language,
          [{ value: 'auto', label: 'Auto' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }],
          (value) => setSetting({ language: value as RuntimeSettings['language'] })),
        selectField(x('Status metric', 'ステータス項目'), settings.statusMetric,
          ['today', 'week', 'month', 'all', 'cost'].map((value) => ({ value, label: value })),
          (value) => setSetting({ statusMetric: value as RuntimeSettings['statusMetric'] })),
        h('label', { className: 'check' },
          h('input', { type: 'checkbox', checked: settings.showStatusBar, onchange: (event: Event) => setSetting({ showStatusBar: (event.target as HTMLInputElement).checked }) }),
          x('Show status bar item', 'ステータスバー項目を表示')),
        (() => {
          const input = h('input', {
            type: 'text', placeholder: 'tokscale', maxlength: '1024', dataset: { fk: 'cli-path' },
            onchange: (event: Event) => setSetting({ cliPath: (event.target as HTMLInputElement).value })
          }) as HTMLInputElement
          input.value = settings.cliPath
          return h('label', { className: 'field' }, h('span', {}, x('Tokscale CLI path', 'Tokscale CLIパス')), input)
        })())),
    card(x('Dashboard filters', 'ダッシュボード絞り込み'), null,
      h('div', { className: 'stack gap-sm' },
        selectField(x('Range', '期間'), store.filters.range ?? '365d',
          ['30d', '90d', '365d', 'year', 'all'].map((value) => ({ value, label: value })),
          (value) => updateFilters({ range: value as UsageFilters['range'] })),
        selectField(x('Agent filter', 'エージェント絞り込み'), store.filters.client ?? '',
          [{ value: '', label: x('All agents', '全エージェント') }, ...data.clients.map((client) => ({ value: client.client, label: client.client }))],
          (value) => updateFilters({ client: value || undefined })),
        selectField(x('Model filter', 'モデル絞り込み'), store.filters.model ?? '',
          [{ value: '', label: x('All models', '全モデル') }, ...[...new Set(data.models.map((model) => model.modelId).filter((value): value is string => value !== null))].map((value) => ({ value, label: value }))],
          (value) => updateFilters({ model: value || undefined })))),
    card(t('backup'), x('Restore validates size, JSON shape, schema, checksum, manifest and host before replacement. Current data remains intact when validation fails.', '復元は置換前にサイズ・JSON・スキーマ・checksum・manifest・hostを検証します。検証失敗時は現在のデータを維持します。'),
      h('div', { className: 'stack gap-sm' },
        h('div', { className: 'row gap-sm' },
          h('button', { className: 'btn', type: 'button', onclick: () => void action(async () => {
            const backup = await orca.plugin.request('usage.backup.export')
            if (orca.files) {
              await orca.files.saveAs({ suggestedName: backup.suggestedName, mimeType: 'application/json', data: backup.json })
            } else {
              throw new Error(x('File export needs the desktop app.', 'ファイル書き出しにはデスクトップアプリが必要です。'))
            }
          }) }, t('exportBackup')),
          h('button', { className: 'btn', type: 'button', onclick: () => void action(() => orca.plugin.request('usage.refresh', { reason: 'panel' })) }, t('refresh')),
          h('button', { className: 'btn danger', type: 'button', onclick: () => void action(() => orca.plugin.request('usage.disableCollection')) }, 'Disable')),
        textarea,
        h('div', { className: 'row gap-sm' },
          h('button', { className: 'btn', type: 'button', onclick: () => void action(async () => {
            const result = await orca.plugin.request('usage.backup.preview', { json: store.backupText })
            store.backupPreview = result
            if (!result.valid) throw new Error(result.error ?? 'invalid backup')
          }) }, 'Preview restore'),
          h('button', { className: 'btn danger', type: 'button', disabled: !(preview?.valid && store.restoreConfirmed), onclick: () => void action(() => orca.plugin.request('usage.backup.restore', { json: store.backupText, confirm: true })) }, t('restoreBackup'))),
        preview?.valid ? h('label', { className: 'check' },
          h('input', { type: 'checkbox', checked: store.restoreConfirmed, onchange: (event: Event) => { store.restoreConfirmed = (event.target as HTMLInputElement).checked; render() } }),
          t('restoreConfirm')) : null,
        preview ? kv([
          { label: x('Valid', '有効'), value: preview.valid, tone: preview.valid ? 'success' : 'danger' },
          { label: x('Schema', 'スキーマ'), value: preview.schemaVersion ?? '—' },
          { label: x('Created', '作成日時'), value: preview.createdAt ?? '—' },
          { label: x('Revision', 'リビジョン'), value: preview.revision ?? '—' },
          { label: x('Facts', 'ファクト'), value: preview.factCount ?? '—' },
          { label: x('Projections', '投影'), value: preview.projectionCount ?? '—' },
          { label: x('Error', 'エラー'), value: preview.error ?? '—', tone: preview.error ? 'danger' : undefined }
        ]) : null)),
    card(t('thirdParty'), x('Available offline; normal dashboard surfaces do not carry promotional upstream branding.', 'オフラインで参照できます。通常画面に宣伝的な表記はありません。'),
      h('div', { className: 'small stack gap-xs' },
        h('p', {}, 'Token Usage is an independent, unofficial plugin. It executes Tokscale CLI as an external local aggregation engine and does not reuse Tokscale\'s web application, logo, or branding.'),
        h('ul', {},
          h('li', {}, `Tokscale CLI: MIT, Copyright (c) 2025 Junho Yeo. Pinned contract version: ${state.cli.supportedVersion}.`),
          h('li', {}, 'Token Usage plugin: MIT, Copyright (c) 2026 pippirium. See LICENSE in the source repository.'),
          h('li', {}, 'Tokscale web frontend code (AGPL-3.0), compiled frontend data (CC BY 4.0), and logos are not redistributed.')),
        h('p', { className: 'muted' }, 'See LICENSE and THIRD_PARTY_NOTICES.md in the source repository.'))),
    card(t('limitations'), null,
      h('ul', { className: 'small' }, ...state.limitations.map((limitation) => h('li', {}, limitation))),
      h('hr', { className: 'divider' }),
      h('div', { className: 'muted small' }, t('statusClickUnsupported'))))
}

/* ---------- root render ---------- */

function tabContent(data: OverviewResult, state: PluginStateResult, settings: RuntimeSettings): HTMLElement {
  switch (store.activeTab) {
    case 'overview': return overviewTab(data, state, settings)
    case 'activity': return activityTab(data, settings)
    case 'models': return modelsTab(data)
    case 'workspace': return workspaceTab(store.workspace)
    case 'settings': return settingsTab(data, state, settings)
  }
}

function captureScroll(): { window: [number, number]; regions: [string, number, number][] } {
  const regions: [string, number, number][] = []
  Array.from(document.querySelectorAll<HTMLElement>('.tablewrap, .hm-scroll')).forEach((element, index) => {
    if (element.scrollTop !== 0 || element.scrollLeft !== 0) regions.push([`${element.className}:${index}`, element.scrollTop, element.scrollLeft])
  })
  return { window: [window.scrollX, window.scrollY], regions }
}

function restoreScroll(snapshot: ReturnType<typeof captureScroll>): void {
  window.scrollTo(snapshot.window[0], snapshot.window[1])
  const elements = Array.from(document.querySelectorAll<HTMLElement>('.tablewrap, .hm-scroll'))
  for (const [key, top, left] of snapshot.regions) {
    const index = Number(key.split(':')[1])
    const element = elements[index]
    if (element) {
      element.scrollTop = top
      element.scrollLeft = left
    }
  }
}

function render(): void {
  const root = document.getElementById('root')
  if (!root) return
  const activeElement = document.activeElement as HTMLElement | null
  const focusKey = activeElement?.dataset?.fk
  const focusDate = activeElement?.classList.contains('hm-cell') ? activeElement.dataset.date : undefined
  const selectionStart = (activeElement as HTMLTextAreaElement | HTMLInputElement)?.selectionStart
  const selectionEnd = (activeElement as HTMLTextAreaElement | HTMLInputElement)?.selectionEnd
  const scroll = captureScroll()
  clear(root)

  if (store.loading) {
    root.append(h('div', { className: 'spinner' }, x('Loading Token Usage', 'Token Usageを読み込み中')))
    return
  }
  const state = store.state
  const data = store.overview
  const settings = store.settings
  if (!state || !data || !settings) {
    root.append(emptyState(x('Token Usage unavailable', 'Token Usageを利用できません'), store.error ?? x('The worker did not answer.', 'ワーカーから応答がありません。')))
    return
  }

  const tone = state.state === 'error' || state.state === 'incompatible' ? 'danger' as const : data.quality.coverage === 'observed' ? 'success' as const : 'warning' as const
  const tabs: { value: PanelStore['activeTab']; label: string }[] = [
    { value: 'overview', label: t('overview') },
    { value: 'activity', label: t('activity') },
    { value: 'models', label: t('models') },
    { value: 'workspace', label: t('workspace') },
    { value: 'settings', label: t('settings') }
  ]
  root.append(h('div', { className: 'stack gap-md' },
    h('div', { className: 'row between' },
      h('h1', {}, 'Token Usage'),
      h('div', { className: 'row gap-xs' }, badge(state.state, tone), badge(`rev ${data.revision}`))),
    store.error ? callout('danger', t('error'), store.error) : null,
    state.lastError ? callout('danger', x('Last collection error', '前回の収集エラー'), state.lastError) : null,
    !state.collectionConsented ? consentCard(state) : null,
    state.collectionConsented && (state.cli.status === 'notFound' || state.cli.status === 'incompatible') ? installCard(state) : null,
    h('div', { className: 'tabbar', role: 'tablist', 'aria-label': x('Token Usage sections', 'Token Usageセクション') },
      ...tabs.map((tab) => h('button', {
        type: 'button', role: 'tab', 'aria-selected': store.activeTab === tab.value ? 'true' : 'false',
        onclick: () => { store.activeTab = tab.value; render() }
      }, tab.label))),
    h('div', { role: 'tabpanel' }, tabContent(data, state, settings))))

  if (focusKey) {
    const restored = root.querySelector<HTMLElement>(`[data-fk="${focusKey}"]`)
    if (restored) {
      restored.focus()
      if (selectionStart !== null && selectionStart !== undefined && 'setSelectionRange' in restored) {
        ;(restored as HTMLInputElement).setSelectionRange(selectionStart, selectionEnd ?? selectionStart)
      }
    }
  } else if (focusDate) {
    root.querySelector<HTMLElement>(`.hm-cell[data-date="${focusDate}"]`)?.focus()
  }
  restoreScroll(scroll)
  if (!heatmapScrolledToEnd) {
    const region = root.querySelector<HTMLElement>('.hm-scroll')
    if (region && region.scrollWidth > region.clientWidth) {
      region.scrollLeft = region.scrollWidth
      heatmapScrolledToEnd = true
    }
  }
}

orca.plugin.on('usage.changed', () => void refreshData())
if (orca.on) {
  try { orca.on('theme', () => render()) } catch { /* theme events are optional */ }
}
void refreshData()
