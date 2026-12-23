import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { CallForMe } from '../calls/api'
import { callsOver, isWriting, topWindow } from './calls-over'

/** A call while a window is open. Made-up calls. */
const call = (id: string, more: Partial<CallForMe> = {}) => ({ id, hurt: false, mine: false, here: false, closed: null, group: 'HELP', comers: [], ...more }) as unknown as CallForMe
const sent = (step: string, ticks = 'recorded') => ({ step, ticks }) as never
const ids = (calls: readonly CallForMe[]) => calls.map((one) => one.id)

describe('callsOver', () => {
  it('a call nobody of this phone answered stands in the window; one answered before the window opened does not', () => {
    expect(ids(callsOver([call('a'), call('b', { mine: true })], {}, {}, new Set()))).toEqual(['a'])
    expect(ids(callsOver([call('a')], { a: sent('ON_THE_WAY') }, {}, new Set()))).toEqual([])
  })
  it('answered inside the window it stays, so the answer is read; solved, it goes', () => {
    expect(ids(callsOver([call('a')], { a: sent('ON_THE_WAY') }, {}, new Set(['a'])))).toEqual(['a'])
    expect(ids(callsOver([call('a')], { a: sent('SOLVED') }, {}, new Set(['a'])))).toEqual([])
  })
  it('two calls at once: the person hurt stands first', () => {
    expect(ids(callsOver([call('a'), call('b', { hurt: true }), call('c')], {}, {}, new Set()))).toEqual(['b', 'a', 'c'])
  })
  it('a person hurt always stands there, also when this person is coming already', () => {
    expect(ids(callsOver([call('a', { hurt: true, mine: true })], {}, {}, new Set()))).toEqual(['a'])
  })
})

it('the window on top: the last one opened; one under another is still, and is not it', () => {
  const dialog = (name: string, inert: boolean) => ({ name, closest: () => (inert ? {} : null) })
  const page = (list: unknown[]) => ({ querySelectorAll: () => list }) as unknown as Document
  expect(topWindow(page([]))).toBeNull()
  expect(topWindow(page([dialog('under', true), dialog('top', false)]))).toMatchObject({ name: 'top' })
})

it('the frame of every page draws it', () => {
  expect(readFileSync(fileURLToPath(new URL('./view/FloorFrameView.tsx', import.meta.url)), 'utf8')).toContain('<CallsOverWindow strip={strip} />')
})

it('on the page the card stays in sight while a call waits, also scrolled down; answered, it scrolls away with the page', () => {
  expect(readFileSync(fileURLToPath(new URL('./view/FloorFrameView.tsx', import.meta.url)), 'utf8')).toContain("data-waits={waiting > 0 ? 'true' : undefined}")
  expect(readFileSync(fileURLToPath(new URL('./calls-over.css', import.meta.url)), 'utf8')).toMatch(/\.fw-calls-page\[data-waits='true'\] \{[^}]*position: sticky/)
})

it('the focus is left with somebody who writes, in a field or a list of choices; a button or a tick box is no writing', () => {
  const at = (matches: boolean) => ({ matches: () => matches })
  expect([isWriting(null), isWriting(at(true)), isWriting(at(false))]).toEqual([false, true, false])
})
