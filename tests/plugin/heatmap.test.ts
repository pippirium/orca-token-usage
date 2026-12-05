import test from 'node:test'
import assert from 'node:assert/strict'
import { buildHeatmapGrid, familyHue, familyLevelColor } from '../../src/shared/heatmap'
import type { HeatmapDay } from '../../src/shared/model'

function day(date: string, overrides: Partial<HeatmapDay> = {}): HeatmapDay {
  return { date, total: '10', level: 1, state: 'positive', dominantFamily: null, ...overrides }
}

test('grid places dates on GitHub-style Sunday-first week columns', () => {
  // 2025-01-05 is a Sunday, 2025-01-07 the Tuesday after.
  const grid = buildHeatmapGrid([day('2025-01-07'), day('2025-01-05'), day('2025-01-06')])
  assert.equal(grid.weeks.length, 1)
  assert.equal(grid.weeks[0].length, 7)
  assert.equal(grid.weeks[0][0].date, '2025-01-05')
  assert.equal(grid.weeks[0][2].date, '2025-01-07')
  assert.equal(grid.weeks[0][0].state, 'positive')
})

test('padding cells before the first and after the last date are empty and dateless', () => {
  // 2025-01-08 is a Wednesday: three padding cells precede it in its week.
  const grid = buildHeatmapGrid([day('2025-01-08')])
  assert.equal(grid.weeks.length, 1)
  assert.deepEqual(grid.weeks[0].slice(0, 3).map((cell) => cell.state), ['empty', 'empty', 'empty'])
  assert.equal(grid.weeks[0][3].date, '2025-01-08')
  assert.deepEqual(grid.weeks[0].slice(4).map((cell) => cell.state), ['empty', 'empty', 'empty'])
  assert.equal(grid.weeks[0][3].level, 1)
})

test('missing interior dates become unknown rather than zero or positive', () => {
  const grid = buildHeatmapGrid([day('2025-01-05'), day('2025-01-07')])
  assert.equal(grid.weeks[0][1].date, '2025-01-06')
  assert.equal(grid.weeks[0][1].state, 'unknown')
  assert.equal(grid.weeks[0][1].total, null)
})

test('multi-week ranges produce one column per week', () => {
  const grid = buildHeatmapGrid([day('2025-01-05'), day('2025-01-19')])
  assert.equal(grid.weeks.length, 3)
  assert.equal(grid.weeks[2][0].date, '2025-01-19')
})

test('month labels appear when the month changes and start with the first month', () => {
  const grid = buildHeatmapGrid([day('2025-01-15'), day('2025-02-15')])
  assert.equal(grid.monthLabels[0].month, 1)
  assert.ok(grid.monthLabels.some((label) => label.month === 2))
  const februaryIndex = grid.monthLabels.findIndex((label) => label.month === 2)
  const januaryIndex = grid.monthLabels.findIndex((label) => label.month === 1)
  assert.ok(grid.monthLabels[februaryIndex].weekIndex > grid.monthLabels[januaryIndex].weekIndex)
})

test('unavailable states survive into the grid untouched', () => {
  const grid = buildHeatmapGrid([
    day('2025-01-05', { state: 'zero', total: '0', level: 0 }),
    day('2025-01-06', { state: 'conflict', total: null, level: 0 }),
    day('2025-01-07', { state: 'future', total: null, level: 0 })
  ])
  assert.equal(grid.weeks[0][0].state, 'zero')
  assert.equal(grid.weeks[0][1].state, 'conflict')
  assert.equal(grid.weeks[0][2].state, 'future')
})

test('empty input produces an empty grid', () => {
  const grid = buildHeatmapGrid([])
  assert.equal(grid.weeks.length, 0)
  assert.equal(grid.monthLabels.length, 0)
})

test('family hue is stable, deterministic and inside the color wheel', () => {
  assert.equal(familyHue('Claude'), familyHue('Claude'))
  assert.notEqual(familyHue('Claude'), familyHue('GPT'))
  for (const family of ['Claude', 'GPT', 'Gemini', 'unknown']) {
    const hue = familyHue(family)
    assert.ok(hue >= 0 && hue < 360)
  }
})

test('model colors darken with level in light mode and lighten in dark mode', () => {
  const light1 = familyLevelColor('Claude', 1, 'light')
  const light4 = familyLevelColor('Claude', 4, 'light')
  const dark1 = familyLevelColor('Claude', 1, 'dark')
  const dark4 = familyLevelColor('Claude', 4, 'dark')
  assert.notEqual(light1, light4)
  assert.notEqual(dark1, dark4)
  assert.ok(light1.startsWith('hsl('))
  const lightness = (value: string) => Number(value.match(/(\d+(?:\.\d+)?)%\)$/)?.[1] ?? value.match(/% (\d+(?:\.\d+)?)\)/)?.[1])
  assert.ok(lightness(light1)! > lightness(light4)!)
  assert.ok(lightness(dark1)! < lightness(dark4)!)
})
