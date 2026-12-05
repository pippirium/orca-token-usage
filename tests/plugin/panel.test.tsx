import test from 'node:test'
import assert from 'node:assert/strict'
import { mockHost, mount as mountPanel } from 'orca/testing'
import * as panelModule from '../../src/panel'
import { defaultSettings } from '../../src/worker/service'
import { overview } from './helpers'
import type { PluginStateResult, WorkspaceResult } from '../../src/shared/model'

function readyState(): PluginStateResult {
  return {
    revision: 7,
    state: 'ready',
    collectionConsented: true,
    cli: { status: 'found', version: '4.23.1', path: '/tmp/tokscale', supportedVersion: '4.23.1', installSource: 'npm tokscale@4.23.1' },
    lastSuccessAt: '2025-01-03T00:00:00Z',
    lastError: null,
    dataPath: '/tmp/token-usage',
    scheduler: { running: true, refreshMinutes: 5 },
    capabilities: [],
    limitations: ['test limitation']
  }
}

function workspaceResult(): WorkspaceResult {
  return {
    revision: 7,
    workspace: { id: 'w1', name: 'repo', path: '/tmp/repo', branch: 'main', hostId: 'local', kind: 'worktree' },
    scope: 'worktree',
    rows: [],
    unknownRows: [],
    total: { input: '100', output: '20', cacheRead: '10', cacheWrite: '5', reasoning: '2', total: '137', costUsd: '1.25' },
    limitation: null
  }
}

test('panel renders the localized dashboard with real worker-shaped responses', async () => {
  const data = overview({
    heatmap: [{ date: '2025-01-02', total: '137', level: 4, state: 'positive', dominantFamily: 'Claude' }],
    models: [{ input: '100', output: '20', cacheRead: '10', cacheWrite: '5', reasoning: '2', total: '137', client: 'claude', provider: 'anthropic', family: 'Claude', modelId: 'claude-sonnet-4', costUsd: '1.25', messages: 1, coverage: 'partial' }],
    clients: [{ input: '100', output: '20', cacheRead: '10', cacheWrite: '5', reasoning: '2', total: '137', client: 'claude', costUsd: '1.25', messages: 1 }]
  })
  const host = mockHost({
    settings: { language: 'ja' },
    requests: {
      'usage.state': readyState(),
      'usage.overview': data,
      'usage.workspace': workspaceResult(),
      'usage.settings.get': { ...defaultSettings, language: 'ja' },
      'usage.day': {
        revision: 7,
        date: '2025-01-02',
        total: data.totals.all,
        models: data.models,
        clients: data.clients,
        quality: data.quality,
        facts: []
      }
    }
  })
  const panel = await mountPanel(panelModule, { host, locale: 'ja-JP' })
  assert.equal(panel.errors.length, 0, panel.errors.map((issue) => issue.message).join('\n'))
  assert.ok(panel.find({ text: 'Token Usage' }))
  assert.ok(panel.find({ text: '概要' }))
  assert.ok(panel.find({ label: '合計' }))
  await panel.select({ type: 'Tabs' }, 'activity')
  assert.ok(panel.find({ text: /2025-01-02/ }))
  await panel.activateRow({ type: 'Table', label: '日次トークン使用量ヒートマップ' }, '2025-01-02')
  assert.ok(panel.find({ text: /claude-sonnet-4/ }))
  await panel.unmount()
})

test('panel requires explicit install confirmation before calling the install boundary', async () => {
  const notInstalled = { ...readyState(), state: 'notInstalled' as const, cli: { ...readyState().cli, status: 'notFound' as const, path: null, version: null } }
  let installs = 0
  const host = mockHost({
    requests: {
      'usage.state': notInstalled,
      'usage.overview': overview(),
      'usage.workspace': workspaceResult(),
      'usage.settings.get': defaultSettings,
      'usage.installCli': () => { installs += 1; return readyState() }
    }
  })
  const panel = await mountPanel(panelModule, { host })
  assert.equal(panel.errors.length, 0, panel.errors.map((issue) => issue.message).join('\n'))
  const button = panel.find({ type: 'Button', text: /Install Tokscale/ })
  assert.ok(button)
  assert.equal(button.disabled, true)
  await panel.toggle({ type: 'Checkbox' })
  await panel.press({ type: 'Button', text: /Install Tokscale/ })
  assert.equal(installs, 1)
  await panel.unmount()
})
