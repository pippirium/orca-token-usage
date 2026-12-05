import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldNotifyError } from '../../src/worker/notifications'

test('error-only notification throttling repeats neither missing nor identical recent failures', () => {
  const now = 1_000_000_000
  assert.equal(shouldNotifyError(null, 'boom', now), true)
  assert.equal(shouldNotifyError({ message: 'boom', at: now - 1000 }, 'boom', now), false)
  assert.equal(shouldNotifyError({ message: 'boom', at: now - 6 * 60 * 60 * 1000 }, 'boom', now), true)
  assert.equal(shouldNotifyError({ message: 'old', at: now - 1000 }, 'boom', now), true)
  assert.equal(shouldNotifyError('corrupt', 'boom', now), true)
})
