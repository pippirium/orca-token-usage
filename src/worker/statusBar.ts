import type { OverviewResult } from '../shared/model'
import { formatCount, formatJpy, formatUsd } from '../shared/count'
import type { RuntimeSettings } from './service'

export interface StatusBarPresentation {
  visible: boolean
  text: string
  icon: 'bar-chart-3'
  tone: 'neutral' | 'warning' | 'danger'
  tooltip: string
}

export function statusBarPresentation(settings: RuntimeSettings, overview: OverviewResult): StatusBarPresentation {
  if (!settings.showStatusBar) {
    return { visible: false, text: '', icon: 'bar-chart-3', tone: 'neutral', tooltip: 'Token Usage' }
  }
  const metric = settings.statusMetric
  const total = metric === 'today' ? overview.totals.today.total : metric === 'week' ? overview.totals.week.total : metric === 'month' ? overview.totals.month.total : overview.totals.all.total
  const cost = settings.currency === 'JPY' ? formatJpy(overview.cost.jpy) : formatUsd(overview.cost.usd)
  const text = metric === 'cost' ? `TU ${cost}` : `TU ${formatCount(total)}`
  const exact = metric === 'cost' ? cost : (total ?? 'unknown')
  return {
    visible: true,
    text,
    icon: 'bar-chart-3',
    tone: overview.quality.state === 'error' ? 'danger' : overview.quality.coverage === 'conflict' ? 'warning' : 'neutral',
    tooltip: `Token Usage — ${exact}; ${overview.quality.state}, revision ${overview.revision}`
  }
}
