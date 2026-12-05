import test from 'node:test'
import assert from 'node:assert/strict'
import { readRuntimeSettings, validateRuntimeSettingsPatch } from '../../src/worker/orcaService'
import { defaultSettings } from '../../src/worker/service'
import { statusBarPresentation } from '../../src/worker/statusBar'
import { overview } from './helpers'

test('settings validation keeps declared defaults and clamps malformed host values', () => {
  assert.deepEqual(readRuntimeSettings({}), defaultSettings)
  const value = readRuntimeSettings({
    refreshMinutes: 0,
    currency: 'EUR',
    colorMode: 'model',
    workspaceScope: 'repository',
    language: 'ja',
    statusMetric: 'cost',
    showStatusBar: false,
    cliPath: '  /tmp/tokscale  '
  })
  assert.equal(value.refreshMinutes, 5)
  assert.equal(value.currency, 'USD')
  assert.equal(value.colorMode, 'model')
  assert.equal(value.workspaceScope, 'repository')
  assert.equal(value.language, 'ja')
  assert.equal(value.statusMetric, 'cost')
  assert.equal(value.showStatusBar, false)
  assert.equal(value.cliPath, '/tmp/tokscale')
  assert.equal(readRuntimeSettings({ refreshMinutes: 60 }).refreshMinutes, 60)
  assert.equal(readRuntimeSettings({ refreshMinutes: 1441 }).refreshMinutes, 5)
})

test('status bar presentation selects the configured token metric and exposes exact tooltip text', () => {
  const data = overview({
    totals: {
      ...overview().totals,
      today: { ...overview().totals.today, total: '10' },
      week: { ...overview().totals.week, total: '70' },
      month: { ...overview().totals.month, total: '300' },
      all: { ...overview().totals.all, total: '1000' }
    }
  })
  assert.equal(statusBarPresentation({ ...defaultSettings, statusMetric: 'today' }, data).text, 'TU 10')
  assert.equal(statusBarPresentation({ ...defaultSettings, statusMetric: 'week' }, data).text, 'TU 70')
  assert.equal(statusBarPresentation({ ...defaultSettings, statusMetric: 'month' }, data).text, 'TU 300')
  assert.equal(statusBarPresentation({ ...defaultSettings, statusMetric: 'all' }, data).text, 'TU 1K')
  const exact = statusBarPresentation({ ...defaultSettings, statusMetric: 'all' }, data)
  assert.match(exact.tooltip, /1000/)
})

test('status bar cost honors currency, missing values and visibility', () => {
  const data = overview()
  assert.equal(statusBarPresentation({ ...defaultSettings, statusMetric: 'cost', currency: 'USD' }, data).text, 'TU $1.25')
  assert.equal(statusBarPresentation({ ...defaultSettings, statusMetric: 'cost', currency: 'JPY' }, data).text, 'TU ¥188')
  const missing = overview({ cost: { usd: null, jpy: null, fxRate: null, fxObservedAt: null, priceStatus: 'unknown' } })
  assert.equal(statusBarPresentation({ ...defaultSettings, statusMetric: 'cost' }, missing).text, 'TU —')
  assert.equal(statusBarPresentation({ ...defaultSettings, showStatusBar: false }, data).visible, false)
})

test('status bar tone distinguishes error and conflict quality without hiding neutral partial coverage', () => {
  const ready = overview()
  assert.equal(statusBarPresentation(defaultSettings, ready).tone, 'neutral')
  const conflict = overview({ quality: { ...ready.quality, coverage: 'conflict' } })
  assert.equal(statusBarPresentation(defaultSettings, conflict).tone, 'warning')
  const error = overview({ quality: { ...ready.quality, state: 'error' } })
  assert.equal(statusBarPresentation(defaultSettings, error).tone, 'danger')
})


test('runtime settings patches are schema-validated before being persisted', () => {
  assert.deepEqual(validateRuntimeSettingsPatch({ refreshMinutes: 30, currency: 'JPY', cliPath: ' /tmp/tokscale ' }), { refreshMinutes: 30, currency: 'JPY', cliPath: '/tmp/tokscale' })
  assert.throws(() => validateRuntimeSettingsPatch({ refreshMinutes: 0 }), /refreshMinutes/)
  assert.throws(() => validateRuntimeSettingsPatch({ currency: 'EUR' }), /currency/)
  assert.throws(() => validateRuntimeSettingsPatch({ showStatusBar: 'yes' }), /showStatusBar/)
  assert.deepEqual(validateRuntimeSettingsPatch({ unknownFutureKey: 'ignored' }), {})
})
