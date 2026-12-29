import { describe, expect, it } from 'vitest'
import { faultPlace } from './fault-place.js'

const withStack = (message: string, frames: string[]) => { const error = new Error(message); error.stack = [`Error: ${message}`, ...frames].join('\n'); return error }

describe('the place of a fault without its words', () => {
  it('the first frame of our own code, also under a library', () => {
    expect(faultPlace(withStack('Unique constraint failed', ['    at run (/app/node_modules/@prisma/client/runtime/library.js:12:3)', '    at save (/app/apps/api/dist/services/messages/thread-store.js:571:9)', '    at next (/app/apps/api/dist/routes/messages.routes.js:4:1)'])))
      .toBe('services/messages/thread-store.js:571')
  })
  it('🔴 nothing of the message, also when it looks like a frame', () => {
    const error = withStack('Buyer wrote:\n    at my house (services/Anna-Prova.ts:12) call me', ['    at next (node:internal/process:1:1)'])
    expect(faultPlace(error)).toBeNull()
  })
  it('a fault that was wrapped keeps its first place; no Error has none', () => {
    expect(faultPlace(Object.assign(new Error('x could not read'), { place: 'services/a.ts:1' }))).toBe('services/a.ts:1')
    expect([faultPlace('words'), faultPlace(null), faultPlace({})]).toEqual([null, null, null])
  })
})
