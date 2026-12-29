import { describe, expect, it } from 'vitest'
import { typedPlain, typedShown } from './typed-decimal'

describe('a number a person types', () => {
  it('keeps the comma of an Italian under their fingers, and a point for the server', () => {
    let kept = ''
    for (const key of ['1', '0', ',', '5']) kept = typedPlain(typedShown(kept, 'it') + key)
    expect([kept, typedShown(kept, 'it'), typedShown(kept, 'en')]).toEqual(['10.5', '10,5', '10.5'])
  })
})
