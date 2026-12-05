import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CliError, FixtureTokscaleAdapter, TokscaleCliAdapter, parseVersion, type CommandRunner } from '../../src/adapters/tokscale/cli'

const context = { hostKey: 'h', runId: 'r', reportingTimezone: 'UTC', now: '2025-01-03T00:00:00Z' }
const stdoutFixture = (name: string) => readFileSync(`fixtures/tokscale/${name}`, 'utf8')

function runnerFor(version = 'tokscale 4.23.1'): { runner: CommandRunner; calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    runner: async (_command, args) => {
      calls.push([...args])
      if (args[0] === '--version') return { code: 0, stdout: `${version}\n`, stderr: '', timedOut: false }
      const joined = args.join(' ')
      if (joined.includes(' graph ')) return { code: 0, stdout: stdoutFixture('graph.json'), stderr: '', timedOut: false }
      if (joined.includes('client,session,model')) return { code: 0, stdout: stdoutFixture('sessions.json'), stderr: '', timedOut: false }
      if (joined.includes('workspace,model')) return { code: 0, stdout: stdoutFixture('workspace.json'), stderr: '', timedOut: false }
      return { code: 2, stdout: '', stderr: 'unexpected invocation', timedOut: false }
    }
  }
}

test('detects only the pinned validated Tokscale version', async () => {
  const compatible = new TokscaleCliAdapter('tokscale', runnerFor().runner)
  assert.deepEqual(await compatible.detect(), { status: 'found', version: '4.23.1', path: 'tokscale' })
  const old = new TokscaleCliAdapter('tokscale', runnerFor('tokscale 4.22.0').runner)
  assert.deepEqual(await old.detect(), { status: 'incompatible', version: '4.22.0', path: 'tokscale' })
  const futureMajor = new TokscaleCliAdapter('tokscale', runnerFor('tokscale 5.0.0').runner)
  assert.equal((await futureMajor.detect()).status, 'incompatible')
})

test('collect invokes offline graph and grouped model reports with argument arrays and no spinner', async () => {
  const mock = runnerFor()
  const adapter = new TokscaleCliAdapter('tokscale', mock.runner)
  const result = await adapter.collect(context)
  assert.equal(result.cliVersion, '4.23.1')
  assert.equal(result.facts.length, 1)
  assert.equal(result.projections.length, 3)
  const commands = mock.calls.filter((args) => args[0] !== '--version')
  assert.equal(commands.length, 3)
  for (const args of commands) {
    assert.equal(args[0], '--offline')
    assert.ok(args.includes('--no-spinner'))
  }
  assert.deepEqual(commands[0].slice(0, 3), ['--offline', 'graph', '--no-spinner'])
  assert.ok(commands[1].includes('client,session,model'))
  assert.ok(commands[2].includes('workspace,model'))
  assert.ok(commands[2].includes('--merge-worktrees'))
  assert.match(result.sourceHash, /^[0-9a-f]{64}$/)
})


test('successful CLI stderr diagnostics are deduplicated into collection warnings', async () => {
  const warning = 'tokscale: some usage is partial, unpriced, or has stale pricing; token=SECRET'
  const base = runnerFor()
  const runner: CommandRunner = async (command, args) => {
    const result = await base.runner(command, args)
    return args[0] === '--version' ? result : { ...result, stderr: `${warning}\n${warning}\n` }
  }
  const result = await new TokscaleCliAdapter('tokscale', runner).collect(context)
  const matching = result.warnings.filter((entry) => entry.includes('partial, unpriced'))
  assert.equal(matching.length, 1)
  assert.match(matching[0], /token=<redacted>/)
  assert.doesNotMatch(matching[0], /SECRET/)
})

test('fixture adapter parses the same fixed contract without executing a CLI', async () => {
  const adapter = new FixtureTokscaleAdapter('fixtures/tokscale')
  assert.deepEqual(await adapter.detect(), { status: 'found', version: '4.23.1', path: 'fixture:fixtures/tokscale' })
  const result = await adapter.collect(context)
  assert.equal(result.facts.length, 1)
  assert.equal(result.projections.length, 3)
})

test('missing executable and incompatible versions are distinct adapter states', async () => {
  const missing = new TokscaleCliAdapter('definitely-missing-tokscale', async () => {
    throw new Error('spawn missing ENOENT')
  })
  assert.deepEqual(await missing.detect(), { status: 'notFound', version: null, path: null })
  await assert.rejects(() => missing.collect(context), (error) => error instanceof CliError && error.code === 'notFound')
})

test('non-zero exit, invalid JSON and timeout become typed adapter failures with redacted stderr', async () => {
  const base = runnerFor()
  const failing: CommandRunner = async (_command, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'tokscale 4.23.1\n', stderr: '', timedOut: false }
    return { code: 9, stdout: '', stderr: 'token=SECRET password=pw', timedOut: false }
  }
  await assert.rejects(() => new TokscaleCliAdapter('tokscale', failing).collect(context), (error) => {
    assert.ok(error instanceof CliError)
    assert.equal(error.code, 'failed')
    assert.match(error.detail ?? '', /token=<redacted>/)
    assert.doesNotMatch(error.detail ?? '', /SECRET/)
    return true
  })

  const invalid: CommandRunner = async (_command, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'tokscale 4.23.1\n', stderr: '', timedOut: false }
    return { code: 0, stdout: '{not-json', stderr: '', timedOut: false }
  }
  await assert.rejects(() => new TokscaleCliAdapter('tokscale', invalid).collect(context), /valid JSON/)

  const timeout: CommandRunner = async (_command, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'tokscale 4.23.1\n', stderr: '', timedOut: false }
    return { code: 124, stdout: '', stderr: '', timedOut: true }
  }
  await assert.rejects(() => new TokscaleCliAdapter('tokscale', timeout).collect(context), (error) => error instanceof CliError && error.code === 'timeout')
  void base
})

test('schema-invalid but syntactically valid reports fail collection atomically', async () => {
  const invalidShape: CommandRunner = async (_command, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'tokscale 4.23.1\n', stderr: '', timedOut: false }
    if (args.includes('graph')) return { code: 0, stdout: '{"contributions":"bad"}', stderr: '', timedOut: false }
    return { code: 0, stdout: '{"entries":[]}', stderr: '', timedOut: false }
  }
  await assert.rejects(() => new TokscaleCliAdapter('tokscale', invalidShape).collect(context), /failed validation/)
})

test('version parser accepts upstream banner forms and rejects unrelated text', () => {
  assert.equal(parseVersion('tokscale 4.23.1'), '4.23.1')
  assert.equal(parseVersion('v4.23.1'), '4.23.1')
  assert.equal(parseVersion('4.23.1'), '4.23.1')
  assert.equal(parseVersion('no version here'), null)
})
