import type { ISODate } from './model'

const DAY_MS = 24 * 60 * 60 * 1000

export function validDay(value: unknown): value is ISODate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && utcDay(new Date(time)) === value
}

export function utcDay(date: Date): ISODate {
  return date.toISOString().slice(0, 10)
}

export function localToday(now = new Date()): ISODate {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function addDays(day: ISODate, delta: number): ISODate {
  return utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS))
}

export function daysBetween(start: ISODate, end: ISODate): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS)
}

export function enumerateDays(start: ISODate, end: ISODate): ISODate[] {
  if (daysBetween(start, end) < 0) return []
  const out: ISODate[] = []
  for (let day = start; day <= end; day = addDays(day, 1)) out.push(day)
  return out
}

export function mondayOfWeek(day: ISODate): ISODate {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  const delta = weekday === 0 ? -6 : 1 - weekday
  return addDays(day, delta)
}

export function monthStart(day: ISODate): ISODate {
  return `${day.slice(0, 7)}-01`
}

export function yearOf(day: ISODate): string {
  return day.slice(0, 4)
}
