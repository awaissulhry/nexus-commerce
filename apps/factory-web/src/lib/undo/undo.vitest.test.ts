import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { standsIssues, type StandsOn } from '@nexus/factory-domain/core/take-back'
import { ApiError, networkError } from '../api/errors'
import { I18nProvider } from '../i18n/provider'
import { FIRST, nextBar, UNDO_SECONDS, undoLost, undoRefusalSaid, type UndoBarState, type UndoBarStep } from './model'
import { ToastPlace } from './place'
import { useUndo, type UndoAsk, type UndoTools } from './use-undo'
import { SaidLine, UndoBar, type UndoBarProps } from './view/UndoBar'
import { undoWordsFor } from './words'

/**
 * The Undo bar: its states, one key for every press, a lost answer that keeps the bar, and the server's no by the name of what stands on
 * the act. The toast is caught (the design system's own provider draws in a browser); what it was given is read here. Made-up records.
 */

const caught = vi.hoisted(() => ({ toasts: [] as { message: unknown; tone: string | undefined; duration: number | undefined }[] }))
vi.mock('@nexus/ui/components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nexus/ui/components')>()),
  useToast: () => ({ toast: (message: unknown, tone?: string, opts?: { duration?: number }) => void caught.toasts.push({ message, tone, duration: opts?.duration }) }),
}))

const steps = (...all: UndoBarStep[]): UndoBarState => all.reduce(nextBar, FIRST)
const en = undoWordsFor('en', 'office')
const SHIPMENT: StandsOn = { type: 'Shipment', id: 'shp-1', label: 'SH-12', words: { en: 'Shipment SH-12 left on 22 Dec', it: 'La spedizione SH-12 è partita il 22 dic' } }
const refused = (issues: ConstructorParameters<typeof ApiError>[5]) => new ApiError('conflict', 409, 'conflict', 'Refused in English.', null, issues)

describe('the bar\'s states', () => {
  it('ready → going → over; the time ends a bar nobody pressed', () => {
    expect(steps('press').phase).toBe('going')
    expect(steps('press', 'end').phase).toBe('over')
    expect(steps('time').phase).toBe('over')
  })
  it('a take-back on its way outlives the time, and a lost answer keeps the bar', () => {
    expect(steps('press', 'time')).toEqual({ phase: 'going', timeUp: true })
    expect(steps('press', 'time', 'lost').phase).toBe('lost')
    expect(steps('press', 'lost', 'time').phase).toBe('lost')
    expect(steps('press', 'lost', 'press').phase).toBe('going')
    expect(steps('press', 'lost', 'press', 'end').phase).toBe('over')
  })
  it('while the act\'s own window asks, the button stays for the time that is left', () => {
    expect(steps('press', 'kept').phase).toBe('ready')
    expect(steps('press', 'time', 'kept').phase).toBe('over')
  })
  it('over is over: nothing brings it back', () => {
    for (const step of ['press', 'time', 'lost', 'kept'] as const) expect(steps('press', 'end', step).phase).toBe('over')
  })
})

describe('what a failed take-back means', () => {
  it('no answer, a server error, "wait" and "sign in": send it again; the server\'s no: not', () => {
    expect(undoLost(networkError(new Error('down')))).toBe(true)
    expect(undoLost(new TypeError('x'))).toBe(true)
    for (const kind of ['internal', 'rate_limited', 'contract', 'signed_out', 'unavailable'] as const) expect(undoLost(new ApiError(kind, 0, 'x', 'x')), kind).toBe(true)
    for (const kind of ['conflict', 'not_found', 'invalid', 'forbidden', 'step_up'] as const) expect(undoLost(new ApiError(kind, 0, 'x', 'x')), kind).toBe(false)
  })
  it('what stands on it is said in the reader\'s language, its number apart so it can be the link', () => {
    const error = refused(standsIssues([SHIPMENT]))
    expect(undoRefusalSaid(error, 'en', en)).toEqual([
      { text: 'Shipment ', record: null },
      { text: 'SH-12', record: { type: 'Shipment', id: 'shp-1', label: 'SH-12' } },
      { text: ' left on 22 Dec: undo that first.', record: null },
    ])
    expect(undoRefusalSaid(error, 'it', en).map((part) => part.text).join('')).toBe('La spedizione SH-12 è partita il 22 dic: annulla prima quel passo.')
    // The page's own words never hide what stands on it.
    expect(undoRefusalSaid(error, 'en', en, 'Something else.')).toHaveLength(3)
  })
  it('another no: the page\'s own words, else one plain sentence, never the API\'s English', () => {
    expect(undoRefusalSaid(refused([]), 'en', en, 'The next step has it already.')).toEqual([{ text: 'The next step has it already.', record: null }])
    expect(undoRefusalSaid(refused([]), 'en', en)).toEqual([{ text: 'It changed since. Look at it now before you do more.', record: null }])
    expect(undoRefusalSaid(new ApiError('forbidden', 403, 'forbidden', 'Refused in English.'), 'en', en)).toEqual([{ text: 'It cannot be undone here. Nothing changed.', record: null }])
  })
  it('the portal reads its own words', () => {
    expect(undoWordsFor('it', 'outside')('again')).toBe('Riprovate')
    expect(undoWordsFor('it', 'office')('again')).toBe('Riprova')
  })
})

describe('doneWithUndo', () => {
  beforeEach(() => void (caught.toasts.length = 0))
  afterEach(() => void vi.useRealTimers())

  /** The hook as a page has it, under a shell's place for messages. */
  function tools(): UndoTools {
    let made: UndoTools | null = null
    function Page() {
      made = useUndo()
      return null
    }
    const hrefOf = (record: { readonly type: string; readonly id: string }) => `/w/SEED/${record.type}/${record.id}`
    renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: {}, children: createElement(ToastPlace, { hrefOf, children: createElement(Page) }) }))
    return made!
  }
  /** An Undo of one act says nothing on its way. */
  const quiet = () => undefined
  const barOf = (at = 0): UndoBarProps => (caught.toasts[at]!.message as ReactElement<UndoBarProps>).props
  const html = (message: unknown): string => renderToStaticMarkup(createElement('span', null, message as ReactNode))
  const ask = (over: Partial<UndoAsk> = {}): UndoAsk => ({ message: 'SO-0108 is confirmed.', undo: async () => undefined, ...over })

  it('one message with the button inside, 10 seconds when nothing else is asked', () => {
    tools().doneWithUndo(ask())
    expect(caught.toasts).toHaveLength(1)
    expect(caught.toasts[0]!.tone).toBe('success')
    expect(UNDO_SECONDS).toBe(10)
    expect(barOf().ms).toBe(10_000)
    // The bar ends itself: the message under it is given longer, so a lost answer can stay.
    expect(caught.toasts[0]!.duration!).toBeGreaterThan(60_000)
    expect(html(caught.toasts[0]!.message)).toMatch(/SO-0108 is confirmed\..*<button[^>]*>Undo<\/button>/)
    tools().doneWithUndo(ask({ seconds: 8 }))
    expect(barOf(1).ms).toBe(8_000)
  })

  it('a lost answer keeps the bar, and the second press sends the SAME key; then it says it is undone and the page reads again', async () => {
    const keys: string[] = []
    let read = 0
    tools().doneWithUndo(
      ask({
        undo: async (key) => {
          keys.push(key)
          if (keys.length === 1) throw networkError(new Error('down'))
        },
        onAnswer: () => void read++,
      }),
    )
    expect(await barOf().onUndo(quiet)).toBe('lost')
    expect(caught.toasts).toHaveLength(1)
    expect(read).toBe(0)
    expect(await barOf().onUndo(quiet)).toBe('end')
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(caught.toasts[1]!.tone).toBe('success')
    expect(html(caught.toasts[1]!.message)).toContain('Undone.')
    expect(read).toBe(1)
  })

  it('two acts have two keys', async () => {
    const keys: string[] = []
    const undo = async (key: string) => void keys.push(key)
    const { doneWithUndo } = tools()
    doneWithUndo(ask({ undo }))
    doneWithUndo(ask({ undo }))
    await barOf(0).onUndo(quiet)
    await barOf(1).onUndo(quiet)
    expect(new Set(keys).size).toBe(2)
  })

  it('the server\'s no: what stands on it, with its link to the record; the bar goes and the page reads again', async () => {
    let read = 0
    tools().doneWithUndo(ask({ undo: async () => Promise.reject(refused(standsIssues([SHIPMENT]))), onAnswer: () => void read++ }))
    expect(await barOf().onUndo(quiet)).toBe('end')
    expect(caught.toasts[1]!.tone).toBe('danger')
    const said = html(caught.toasts[1]!.message)
    expect(said).toMatch(/<a [^>]*href="\/w\/SEED\/Shipment\/shp-1"[^>]*>SH-12<\/a> left on 22 Dec: undo that first\./)
    expect(read).toBe(1)
  })

  it('an act that says it itself: nothing more is said; one that asks first keeps its button', async () => {
    tools().doneWithUndo(ask({ undo: async () => 'said' }))
    expect(await barOf().onUndo(quiet)).toBe('end')
    tools().doneWithUndo(ask({ undo: async () => 'kept' }))
    expect(await barOf(1).onUndo(quiet)).toBe('kept')
    expect(caught.toasts).toHaveLength(2)
  })

  it('ended before it was drawn, or after: the bar goes', () => {
    const early = tools().doneWithUndo(ask())
    const end = vi.fn()
    early.end()
    barOf().onReady(end)
    expect(end).toHaveBeenCalledTimes(1)
    const late = tools().doneWithUndo(ask())
    barOf(1).onReady(end)
    expect(end).toHaveBeenCalledTimes(1)
    late.end()
    expect(end).toHaveBeenCalledTimes(2)
  })
})

describe('what it draws', () => {
  it('a record the reader has no page for is plain words', () => {
    const parts = undoRefusalSaid(refused(standsIssues([SHIPMENT])), 'en', en)
    expect(renderToStaticMarkup(createElement(SaidLine, { parts, hrefOf: null }))).toBe('<span>Shipment SH-12 left on 22 Dec: undo that first.</span>')
  })
  it('a long name never pushes the message off the screen, and several in a window leave the window its own', () => {
    const css = readFileSync(new URL('../../shell/base.css', import.meta.url), 'utf8')
    const ds = readFileSync(new URL('../../../../../packages/ui/src/styles/components.css', import.meta.url), 'utf8')
    const rule = (sheet: string, start: string) => sheet.slice(sheet.indexOf(`\n${start}`)).split('}')[0]!
    // The design system's part: from edge to edge, in the middle, a long word broken. Ours moves only the end edge; a middle or a width of our own
    // would stand against it (the messages once stood in the right half of the page).
    expect(rule(ds, '.nds-toasts {')).toMatch(/inset-inline: 12px;\s*margin-inline: auto;/)
    expect(rule(ds, '.nds-toast {')).toMatch(/max-width: min\(100%, 560px\);\s*overflow-wrap: anywhere;/)
    expect(rule(css, '.nds-toasts.nds-toasts {')).toContain('inset-inline-end: calc(')
    expect(rule(css, '.nds-toasts.nds-toasts {')).not.toMatch(/(?:left|width|transform):/)
    expect(readFileSync(new URL('./undo.css', import.meta.url), 'utf8')).toMatch(/\.fw-undo-window \{[^}]*max-height:[^}]*overflow-y: auto;/)
  })
  it('the message goes with its bar, and a bar with no answer is no "done"', () => {
    const css = readFileSync(new URL('./undo.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.nds-toast:has\(\.fw-undo-over\) \{\s*display: none;/)
    expect(css).toContain('.nds-toast:has(.fw-undo-lost) .dot')
    const bar = createElement(UndoBar, { message: 'Done.', words: { undo: 'Undo', lost: 'Not undone yet', again: 'Try again', leave: 'Leave it as it is' }, ms: 1000, onHere: async () => true, onUndo: async () => 'end' as const, onReady: () => undefined })
    expect(renderToStaticMarkup(bar)).toContain('class="fw-undo"')
  })

  it('a button for what comes next stands in one row with Undo, not in the sentence', () => {
    const bar = createElement(UndoBar, { message: 'Packed. Now print.', act: createElement('button', null, 'Print'), words: { undo: 'Undo', lost: 'Not undone yet', again: 'Try again', leave: 'Leave it as it is' }, ms: 1000, onHere: async () => true, onUndo: async () => 'end' as const, onReady: () => undefined })
    expect(renderToStaticMarkup(bar)).toMatch(/<span>Packed\. Now print\.<\/span><span class="fw-undo-acts"><span><button>Print<\/button><\/span><button[^>]*>.*Undo.*<\/button><\/span>/)
  })
})
