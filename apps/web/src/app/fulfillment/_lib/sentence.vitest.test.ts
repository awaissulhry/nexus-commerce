import { describe, expect, it } from 'vitest'
import { asSentence } from './sentence'

describe('asSentence', () => {
  it('ends server words with a full stop, keeps ones that have it, empty stays empty', () => {
    expect(asSentence('Service unavailable')).toBe('Service unavailable.')
    expect(asSentence(' Audit read-only ')).toBe('Audit read-only.')
    expect(asSentence('Nexus answered 503.')).toBe('Nexus answered 503.')
    expect(asSentence('Is it shipped?')).toBe('Is it shipped?')
    expect(asSentence('')).toBe('')
    expect(asSentence(null)).toBe('')
  })
})
