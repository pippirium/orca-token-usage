export type Locale = 'en' | 'ja'

const dictionaries = {
  en: {
    enableTitle: 'Local collection is off',
    enableBody: 'Token Usage does not run Tokscale until you explicitly enable local collection. Reports use Tokscale offline mode; usage, conversations and code are not sent externally by this plugin.',
    enableButton: 'Enable local collection',
    installButton: 'Install Tokscale 4.23.1 (npm, plugin-managed)',
    refresh: 'Refresh',
    overview: 'Overview',
    activity: 'Activity',
    day: 'Day',
    workspace: 'Workspace',
    settings: 'Settings',
    allTime: 'All time',
    today: 'Today',
    week: 'This week',
    month: 'This month',
    estimatedCost: 'Estimated cost',
    quality: 'Data quality',
    topModels: 'Top models',
    agents: 'Agents',
    breakdown: 'Token breakdown',
    records: 'Records',
    currentStreak: 'Current streak',
    longestStreak: 'Longest streak',
    activeDays: 'Active days',
    average: 'Average',
    unknown: 'Unknown',
    future: 'Future',
    zero: 'Zero',
    date: 'Date',
    models: 'Models',
    backup: 'Backup',
    exportBackup: 'Export backup',
    restoreBackup: 'Restore backup',
    restoreConfirm: 'I understand restore replaces current Token Usage data',
    restorePlaceholder: 'Paste a backup JSON document here',
    thirdParty: 'Licenses and third-party notices',
    limitations: 'Known limitations',
    noData: 'No usage data yet',
    collecting: 'Collecting…',
    error: 'Error',
    installRequired: 'Tokscale CLI was not found. Install the pinned version into the plugin-managed directory, or configure an existing compatible CLI after validation.',
    statusClickUnsupported: 'Orca 1.4.281 exposes no public API that opens a specific sidebar panel. Use the Token Usage icon in the right sidebar.',
    heatmapColorLimited: 'Exact GitHub green and per-model custom colors are not exposed by Orca components 1.4.281; this view uses accessible theme tones and preserves exact values in text.',
    remoteWorkspaceUnsupported: 'Remote workspaces are not attributed in v1.'
  },
  ja: {
    enableTitle: 'ローカル収集はオフです',
    enableBody: '明示的に有効化するまで Token Usage は Tokscale を実行しません。レポートは Tokscale の offline モードを使い、このプラグインは使用量・会話・コードを外部送信しません。',
    enableButton: 'ローカル収集を有効化',
    installButton: 'Tokscale 4.23.1 をインストール (npm・プラグイン管理)',
    refresh: '更新',
    overview: '概要',
    activity: 'アクティビティ',
    day: '日付',
    workspace: 'Workspace',
    settings: '設定',
    allTime: '全期間',
    today: '今日',
    week: '今週',
    month: '今月',
    estimatedCost: '推定コスト',
    quality: 'データ品質',
    topModels: '上位モデル',
    agents: 'エージェント',
    breakdown: 'トークン内訳',
    records: '記録',
    currentStreak: '現在の連続日数',
    longestStreak: '最長連続日数',
    activeDays: '活動日数',
    average: '平均',
    unknown: '不明',
    future: '未来',
    zero: '0',
    date: '日付',
    models: 'モデル',
    backup: 'バックアップ',
    exportBackup: 'バックアップを書き出す',
    restoreBackup: 'バックアップを復元',
    restoreConfirm: '現在の Token Usage データが置き換わることを理解しました',
    restorePlaceholder: 'バックアップJSONをここに貼り付け',
    thirdParty: 'ライセンスと第三者情報',
    limitations: '既知の制約',
    noData: '使用量データがまだありません',
    collecting: '収集中…',
    error: 'エラー',
    installRequired: 'Tokscale CLI が見つかりません。固定版をプラグイン管理領域に導入するか、検証済みの既存CLIを設定してください。',
    statusClickUnsupported: 'Orca 1.4.281には特定のサイドバーパネルを開く公開APIがありません。右サイドバーの Token Usage アイコンを使用してください。',
    heatmapColorLimited: 'Orca components 1.4.281は正確なGitHub緑やモデル別カスタム色を公開していません。テーマトーンで近似し、実数は文字で表示します。',
    remoteWorkspaceUnsupported: 'v1ではリモートWorkspaceへ帰属しません。'
  }
} as const

export type MessageKey = keyof typeof dictionaries.en

export function resolveLocale(setting: unknown, environmentLocale: string | undefined): Locale {
  if (setting === 'en' || setting === 'ja') return setting
  return (environmentLocale ?? '').toLowerCase().startsWith('ja') ? 'ja' : 'en'
}

export function translate(locale: Locale, key: MessageKey): string {
  return dictionaries[locale][key]
}

export function messages(locale: Locale): Record<MessageKey, string> {
  return { ...dictionaries[locale] }
}
