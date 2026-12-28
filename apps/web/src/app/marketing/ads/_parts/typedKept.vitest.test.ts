/** What a window with something typed in it asks before it closes. */
import { describe, expect, it } from 'vitest'
import { isTyped, sameAs } from './TypedKept'

const box = (value: string, isConnected = true) => ({ value, isConnected })
describe('typed and not kept', () => {
  it('only a box that is still there, with something else in it than before', () => {
    expect([isTyped(new Map([[box('a'), 'a']])), isTyped(new Map([[box('ab'), 'a']])), isTyped(new Map([[box('ab', false), 'a']])), isTyped(new Map())]).toEqual([false, true, false, false])
  })
  it('the same words, picks and numbers are no change', () => expect([sameAs([{ a: 1 }], [{ a: 1 }]), sameAs(['a', 'b'], ['b', 'a']), sameAs('', '')]).toEqual([true, false, true]))
})
