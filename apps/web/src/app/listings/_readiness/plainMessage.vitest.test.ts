import { describe, expect, it } from 'vitest'
import { plainMessage } from './plainMessage'

describe('plainMessage: what the readiness check says, in words', () => {
  it('a missing language names both languages, not their codes', () => {
    expect(plainMessage('en content is missing; showing it fallback.')).toBe('The English text is missing. The Italian one shows instead.')
    expect(plainMessage('Title is required by Master — de content is missing; showing it fallback.')).toBe('The German text is missing. The Italian one shows instead.')
    expect(plainMessage('fr content is missing; showing  fallback.')).toBe('The French text is missing.')
  })
  it('every other sentence, a channel’s own words above all, stays word for word', () => {
    for (const said of ['Required and empty', 'Brand is required by Amazon · IT', "The value for 'size_name' is not allowed: it content is missing; showing nothing"]) expect(plainMessage(said)).toBe(said)
  })
})
