import type { HeatmapDay, ISODate } from './model'

export type CellState = HeatmapDay['state'] | 'empty'

export interface HeatmapCell {
  date: ISODate | null
  total: string | null
  level: 0 | 1 | 2 | 3 | 4
  state: CellState
  dominantFamily: string | null
}

export interface MonthLabel {
  weekIndex: number
  month: number
}

export interface HeatmapGrid {
  weeks: HeatmapCell[][]
  monthLabels: MonthLabel[]
}

const DAY_MS = 24 * 60 * 60 * 1000

function parseDay(date: ISODate): number {
  return Date.parse(`${date}T00:00:00.000Z`)
}

function toISODate(epochMs: number): ISODate {
  return new Date(epochMs).toISOString().slice(0, 10)
}

/**
 * Lay heatmap days out as a GitHub-style week grid: columns are weeks starting
 * Sunday, rows are days of week 0 (Sunday) through 6. Dates missing inside the
 * data range render as `unknown`; padding outside the range renders as `empty`.
 */
export function buildHeatmapGrid(days: HeatmapDay[]): HeatmapGrid {
  if (days.length === 0) return { weeks: [], monthLabels: [] }
  const sorted = [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const byDate = new Map(sorted.map((day) => [day.date, day]))
  const firstMs = parseDay(sorted[0].date)
  const lastMs = parseDay(sorted[sorted.length - 1].date)
  const firstDow = new Date(firstMs).getUTCDay()
  const sundayMs = firstMs - firstDow * DAY_MS
  const totalDays = Math.round((lastMs - sundayMs) / DAY_MS) + 1
  const weekCount = Math.ceil(totalDays / 7)

  const weeks: HeatmapCell[][] = []
  for (let week = 0; week < weekCount; week += 1) {
    const column: HeatmapCell[] = []
    for (let dow = 0; dow < 7; dow += 1) {
      const dayMs = sundayMs + (week * 7 + dow) * DAY_MS
      if (dayMs < firstMs || dayMs > lastMs) {
        column.push({ date: null, total: null, level: 0, state: 'empty', dominantFamily: null })
        continue
      }
      const date = toISODate(dayMs)
      const day = byDate.get(date)
      if (day) {
        column.push({ date, total: day.total, level: day.level, state: day.state, dominantFamily: day.dominantFamily })
      } else {
        column.push({ date, total: null, level: 0, state: 'unknown', dominantFamily: null })
      }
    }
    weeks.push(column)
  }

  const monthLabels: MonthLabel[] = []
  let previousMonth = -1
  for (let week = 0; week < weekCount; week += 1) {
    const firstReal = weeks[week].find((cell) => cell.date !== null)
    if (!firstReal?.date) continue
    const month = Number(firstReal.date.slice(5, 7))
    const weekIndexFromSunday = Number(firstReal.date.slice(8, 10))
    if (month !== previousMonth && (monthLabels.length === 0 || weekIndexFromSunday <= 8 || week > monthLabels[monthLabels.length - 1].weekIndex + 1)) {
      monthLabels.push({ weekIndex: week, month })
      previousMonth = month
    }
  }
  return { weeks, monthLabels }
}

/** Hue 0-359 derived from a model family name for the per-model color mode. */
export function familyHue(family: string): number {
  let hash = 0
  for (let index = 0; index < family.length; index += 1) {
    hash = (hash * 31 + family.charCodeAt(index)) >>> 0
  }
  return hash % 360
}

/** Color for a positive day in `model` color mode; lightness steps down as the level rises. */
export function familyLevelColor(family: string, level: 1 | 2 | 3 | 4, scheme: 'light' | 'dark'): string {
  const hue = familyHue(family)
  const lightness = scheme === 'light' ? [72, 58, 45, 33][level - 1] : [22, 32, 45, 60][level - 1]
  const saturation = scheme === 'light' ? 65 : 70
  return `hsl(${hue} ${saturation}% ${lightness}%)`
}
