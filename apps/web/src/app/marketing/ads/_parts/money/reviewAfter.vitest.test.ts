/** The line under the title of "Look and save", after the answer: never a wait that is over, or that a "Stop" ended. */
import { expect, it } from 'vitest'
import { afterWords } from './Review'

const T = 1_000_000, at = (p: Partial<Parameters<typeof afterWords>[0]>) => afterWords({ before: 'They wait 20 seconds before they go to Amazon.', went: 3, queued: [{ stopAt: T + 9_000 }], now: T, taken: false, back: true, ...p })
it('🔴 as long as it waits it counts down; after that it says what is left to do; after a stop, or when nothing went, nothing', () => {
  expect([at({}), at({ now: T + 9_000 }), at({ now: T + 9_000, stopOnly: true }), at({ now: T + 9_000, back: false }), at({ taken: true }), at({ went: 0 })]).toEqual([
    'You can stop it for 9 seconds.', 'The time to stop it is over. You can take it back.', 'The time to stop it is over. The change log can take it back.', 'The time to stop it is over.', undefined, undefined])
})
it('what went at once keeps its own line', () => expect(at({ queued: [] })).toBe('They wait 20 seconds before they go to Amazon.'))
