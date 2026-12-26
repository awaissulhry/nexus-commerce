/**
 * The description field of the record: nothing is saved when nobody typed, nothing goes out of a text without a word, and
 * shown text is cleaned like saved text. Node has no React renderer, so only the scheduling of the hooks is replaced (as in
 * useMatrix.reload.vitest.test.ts); the element behind the ref is a small one that reads its HTML back as a browser does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { TinyDOMParser, TinyElement } from '@/lib/testing/tinyDom'

const hooks = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: readonly unknown[] }
  const state = { slots: [] as Slot[], index: 0, effects: [] as Array<() => void>, dirty: false }
  const same = (a?: readonly unknown[], b?: readonly unknown[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const memo = (make: () => unknown, deps: readonly unknown[]) => {
    const index = state.index++
    if (!same(state.slots[index]?.deps, deps)) state.slots[index] = { deps, value: make() }
    return state.slots[index].value
  }
  return { state, react: {
    useState: (initial: unknown) => {
      const slot = (state.slots[state.index++] ??= { value: initial })
      return [slot.value, (next: unknown) => {
        const value = typeof next === 'function' ? (next as (old: unknown) => unknown)(slot.value) : next
        if (!Object.is(value, slot.value)) { slot.value = value; state.dirty = true }
      }]
    },
    useMemo: memo,
    useId: () => memo(() => 'id', []),
    useRef: (initial: unknown) => memo(() => ({ current: initial }), []),
    useCallback: (fn: unknown, deps: readonly unknown[]) => memo(() => fn, deps),
    useEffect: (run: () => void, deps: readonly unknown[]) => {
      const index = state.index++
      if (same(state.slots[index]?.deps, deps)) return
      state.slots[index] = { deps }
      state.effects.push(run)
    },
  } }
})
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...hooks.react }))

import { HtmlField } from './HtmlField'

type Props = Record<string, unknown> & { children?: unknown }
const page = { activeElement: null as unknown, execCommand: () => true }

/** The field in its record: what it saves comes back as its value, as RecordField does it. */
function open(stored: string, disabled = false) {
  const saved: string[] = []
  let value = stored
  let tree: ReactElement
  let element: TinyElement | null = null
  const under = (node: unknown): Array<ReactElement<Props>> => {
    if (Array.isArray(node)) return node.flatMap(under)
    if (!node || typeof node !== 'object' || !('props' in node)) return []
    const one = node as ReactElement<Props>
    return [one, ...under(one.props.children)]
  }
  const all = () => under(tree)
  const text = (node: unknown): string => (Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' && 'props' in node ? text((node as ReactElement<Props>).props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '')
  const draw = () => {
    do {
      hooks.state.dirty = false
      hooks.state.index = 0
      tree = HtmlField({ value, disabled, onCommit: (next) => { saved.push(next); value = next; hooks.state.dirty = true } })
      // The ref follows the element: an element that comes back is a new, empty one.
      const area = all().find((e) => e.props.role === 'textbox')
      if (!area) element = null
      else { element ??= new TinyElement(); (area.props as { ref: { current: unknown } }).ref.current = element }
      for (const run of hooks.state.effects.splice(0)) run()
    } while (hooks.state.dirty)
  }
  const press = (label: string) => { const b = all().find((e) => e.props.label === label || (e.props.onClick && text(e) === label)); if (!b || b.props.disabled) throw new Error(`no button "${label}"`); (b.props.onClick as () => void)(); draw() }
  const area = () => all().find((e) => e.props.role === 'textbox')!.props
  const source = () => all().find((e) => e.props.spellCheck === false)?.props
  draw()
  return {
    saved, press, words: () => text(tree), shown: () => element?.innerHTML, source,
    locked: () => area().contentEditable === false,
    has: (label: string) => all().some((e) => (e.props.label === label || (e.props.onClick && text(e) === label)) && !e.props.disabled),
    /** A click into the field and out again, with or without typing. */
    leave: (typed?: string) => { if (typed !== undefined) element!.innerHTML = typed; (area().onBlur as (e: unknown) => void)({ currentTarget: element }); draw() },
    typeSource: (html: string) => { (source()!.onChange as (e: unknown) => void)({ target: { value: html } }); draw(); (source()!.onBlur as () => void)(); draw() },
  }
}

const TABLE = '<p>One</p><img src="a"><table><tbody><tr><td>two</td></tr></tbody></table>'

beforeEach(() => { vi.stubGlobal('DOMParser', TinyDOMParser); vi.stubGlobal('document', page); hooks.state.slots = []; hooks.state.effects = [] })
afterEach(() => vi.unstubAllGlobals())

describe('nobody typed: nothing is saved', () => {
  it('back from the HTML source the text is there again, and a click in and out saves nothing', () => {
    const field = open('<p>One <b>two</b></p>')
    field.press('Edit the HTML source')
    ;(field.source()!.onBlur as () => void)()
    field.press('Back to visual editing')
    expect(field.shown()).toBe('<p>One <b>two</b></p>')
    field.leave()
    expect(field.saved).toEqual([])
  })

  it('a text with a table is saved by no click, in the text or in its source', () => {
    const field = open(TABLE)
    field.leave()
    field.press('See the HTML source')
    ;(field.source()!.onBlur as () => void)()
    field.press('Back to the text')
    field.leave()
    expect(field.saved).toEqual([])
  })
})

describe('nothing goes out of a text without a word', () => {
  it('a text with a picture and a table is locked, and the field says why', () => {
    const field = open(TABLE)
    expect(field.locked()).toBe(true)
    expect(field.has('Bold')).toBe(false)
    expect(field.words()).toContain('This text has 1 picture and 1 table. This field cannot keep them, so it is locked. To keep them, change the text in its cell in the sheet')
    field.press('See the HTML source')
    expect(field.source()).toMatchObject({ value: TABLE, readOnly: true })
  })

  it('"Take them out and edit" opens the field; only the next change saves', () => {
    const field = open(TABLE)
    field.press('Take them out and edit')
    expect(field.locked()).toBe(false)
    expect(field.words()).toContain('Your next change saves the text without them.')
    field.leave()
    expect(field.saved).toEqual([])
    field.leave('<p>One and three</p>two')
    expect(field.saved).toEqual(['<p>One and three</p>two'])
    expect(field.words()).not.toContain('This text has')
  })

  it('HTML typed in the source that the field cannot keep: it says what it took out', () => {
    const field = open('<p>One</p>')
    field.press('Edit the HTML source')
    field.typeSource('<p>One</p><table><tr><td>two</td></tr></table>')
    expect(field.saved).toEqual(['<p>One</p>two'])
    expect(field.words()).toContain('Taken out of what you typed: 1 table. This field cannot keep it.')
  })

  it('a person who may not change the text reads what is not shown, without a button', () => {
    const field = open('<p>One</p><img src="a">', true)
    expect(field.words()).toContain('This text has 1 picture. This field does not show it.')
    expect(field.has('Take it out and edit')).toBe(false)
  })
})

describe('a plain text works as before', () => {
  it('typed words are saved once; an emptied text is saved empty', () => {
    const field = open('<p>One</p>')
    expect([field.locked(), field.words()]).toEqual([false, ''])
    field.leave('<p>One two</p>')
    field.leave()
    expect(field.saved).toEqual(['<p>One two</p>'])
    field.leave('')
    expect(field.saved).toEqual(['<p>One two</p>', ''])
  })
})

describe('shown text is cleaned like saved text', () => {
  it('only marks and attributes of the list stand in the field', () => {
    expect(open('<p onclick="a()">One</p><img src="a" onload="a()"><a href="other:1">two</a>').shown()).toBe('<p>One</p><a>two</a>')
  })
})
