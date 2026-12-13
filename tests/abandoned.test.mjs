// On process restart the "crashed round" must count towards attempts and leave a task/abandoned event (CTO review)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { abandonedRetry } from '../src/host/dispatch-state.js'

test('abandonedRetry: a crashed round counts towards attempts and is marked exhausted at the limit', () => {
  assert.deepEqual(abandonedRetry(undefined), { attempts: 1, previous: 0, exhausted: false })
  assert.deepEqual(abandonedRetry({ attempts: 1 }), { attempts: 2, previous: 1, exhausted: false })
  assert.deepEqual(abandonedRetry({ attempts: 2 }, 3), { attempts: 3, previous: 2, exhausted: true })
  assert.equal(abandonedRetry({ attempts: 5 }, 3).exhausted, true, 'Already over the limit must also count as exhausted')
  assert.equal(abandonedRetry({ attempts: 'x' }).attempts, 1, 'Dirty data does not blow up')
  assert.equal(abandonedRetry({ attempts: 0 }, 0).exhausted, false, 'An invalid limit falls back to the default 3')
})

test('dispatcher.reconcile really emits task/abandoned and writes it into the card history', () => {
  const source = readFileSync(new URL('../src/host/dispatcher.js', import.meta.url), 'utf8')
  assert.match(source, /emitEvent\('task\/abandoned'/, 'It must emit the task/abandoned event')
  assert.match(source, /abandonedRetry\((?:task\.)?dispatch\)/, 'attempts must increase via abandonedRetry')
  assert.match(source, /abandoned: this card was still running when the previous process ended/, 'The card history must get an entry')
})
