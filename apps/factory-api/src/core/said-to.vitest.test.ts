import { describe, expect, it } from 'vitest'
import { ConflictError, inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { saidInBoth, saidTo } from './said-to'

describe('a refusal inside a good answer', () => {
  it('is said in the reader’s language when the server has both', () => {
    const changed = new ConflictError('This request changed.', 'Questa richiesta è cambiata.')
    expect([saidTo(changed, 'it'), saidTo(changed, 'en')]).toEqual(['Questa richiesta è cambiata.', 'This request changed.'])
    expect(saidInBoth(changed)).toEqual({ en: 'This request changed.', it: 'Questa richiesta è cambiata.' })
  })

  it('takes the Italian of its first problem when that says the same', () => {
    const wrong = new ValidationError('Write a reason.', [{ path: 'body/reason', ...inWords('Write a reason.', 'Scrivete un motivo.') }])
    expect(saidTo(wrong, 'it')).toBe('Scrivete un motivo.')
  })

  it('leaves a sentence that is the reader’s own already as it is', () => {
    expect(saidInBoth(new ConflictError('Bianca ha già risposto.'))).toEqual({ en: 'Bianca ha già risposto.', it: 'Bianca ha già risposto.' })
  })
})
