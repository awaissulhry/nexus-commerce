import { expect, it } from 'vitest'
import { hexOf, listOf, together } from './model'

it('two changes that wait together are one, voice by voice', () => { expect(together({ name: 'A', voices: { it: { text: 'uno' } } }, { name: 'B', voices: { de: { text: 'zwei' } } })).toEqual({ name: 'B', voices: { it: { text: 'uno' }, de: { text: 'zwei' } } }) })
it('reads a colour as people write it, and refuses what is none', () => { expect(hexOf('2b3038')).toBe('#2B3038'); expect(hexOf('#abc')).toBe('#AABBCC'); expect(hexOf('red')).toBeNull() })
it('takes words with commas, each once', () => { expect(listOf('one-piece, , one-piece, suit ')).toEqual(['one-piece', 'suit']) })
