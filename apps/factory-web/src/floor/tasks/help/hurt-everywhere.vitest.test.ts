import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { HelpWindowView, type HelpWindowModel, type WindowStep } from '../../basket/help/view/HelpWindowView'
import { FLOOR_NAMESPACES } from '../routes'
import { floorRead, floorWrite } from '../shared/task-api'
import { designScreen } from './fixtures'
import type { HelpViewModel } from './view/HelpView'
import { z } from 'zod'

// A window is drawn where it stands: its real one waits for the browser's page.
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<Record<string, unknown>>()), Modal: ({ open, children, footer }: { open: boolean; children: unknown; footer?: unknown }) => (open ? createElement('div', null, children as never, footer as never) : null) }))

/** A person is hurt: whatever Help is doing on this phone, the red button is on the screen, and no request holds the page for ever. */
const draw = (element: React.ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: 'en', children: element }))).replace(/<!-- -->/g, '')
const RED = 'data-hurt-button="true"'

describe('the red button stands in every step', () => {
  const window = (step: WindowStep, online = true): string =>
    draw(createElement(HelpWindowView, { model: { group: 'ALL', open: true, step, basket: { code: 'BN-NZ-0000CV-A', picture: null }, tiles: [], none: null, departments: [], online, whom: null, all: { offer: { six: [], more: [], aboutBasket: false }, names: {}, open: [], size: null } } satisfies HelpWindowModel, onAction: () => undefined }))

  it('of Help over a basket: also while nothing was read, with no network, while another call goes, after a refusal', () => {
    const steps: WindowStep[] = [
      { kind: 'loading' },
      { kind: 'tiles' },
      { kind: 'sending' },
      { kind: 'department' },
      { kind: 'station', departmentId: 'd', stations: [{ id: 's', name: 'Bench 1' }] },
      { kind: 'noStation' },
      { kind: 'voice', typeId: 't', media: 'AUDIO' },
      { kind: 'already', basketCode: 'BN-NZ-0000CV-A' },
      { kind: 'saved', code: 'MATERIAL', ticks: 'saved' },
      { kind: 'problem', problem: { kind: 'offline' } },
      { kind: 'problem', problem: { kind: 'unavailable' } },
    ]
    for (const step of steps) for (const online of [true, false]) expect(window(step, online).split(RED).length - 1, `${step.kind} ${online}`).toBe(1)
  })

  it('of the page Help: in every state it can be in, but where the call for this person hurt is out already (there it says "call again")', () => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    for (const entry of designScreen.cases) {
      const html = draw(createElement(View, { model: entry.model }))
      if (/Call again|NOT SENT YET|Press again/.test(html)) continue
      expect(html.split(RED).length - 1, entry.id).toBe(1)
    }
  })
})

describe('the line on the red button is true', () => {
  const AT_ONCE = 'One press calls for help at once'
  const WAITS = 'Press it: the call waits here and goes by itself. Call out loud too.'
  const View = designScreen.view as ComponentType<{ model: HelpViewModel }>
  const base = (id: string) => designScreen.cases.find((entry) => entry.id === id)!.model as HelpViewModel
  const says = (html: string) => [html.includes(AT_ONCE), html.includes(WAITS)]
  const page = (id: string, change: Partial<HelpViewModel> = {}) => says(draw(createElement(View, { model: { ...base(id), ...change } })))
  const unanswered = (id: string) => ({ frame: { ...base(id).frame, unreachable: true } })

  it('on Help with nothing read: no network, and an office that does not answer', () => {
    expect([page('no-network'), page('no-answer')]).toEqual([[false, true], [false, true]])
  })

  it('over the six pictures', () => {
    expect([page('tiles'), page('tiles-offline'), page('tiles', unanswered('tiles'))]).toEqual([[true, false], [false, true], [false, true]])
  })

  it('while Help still reads', () => {
    expect([page('loading'), page('loading', { online: false }), page('loading', unanswered('loading'))]).toEqual([[true, false], [false, true], [false, true]])
  })

  it('in the help over a basket, in its pictures and in every other step', () => {
    const over = (step: WindowStep, change: Partial<HelpWindowModel> = {}) => says(draw(createElement(HelpWindowView, { model: { group: 'ALL', open: true, step, basket: { code: 'BN-NZ-0000CV-A', picture: null }, tiles: [], none: null, departments: [], online: true, whom: null, all: { offer: { six: [], more: [], aboutBasket: false }, names: {}, open: [], size: null }, ...change }, onAction: () => undefined })))
    for (const step of [{ kind: 'tiles' }, { kind: 'loading' }, { kind: 'sending' }] satisfies WindowStep[]) {
      expect([over(step), over(step, { online: false }), over(step, { unreachable: true })], step.kind).toEqual([[true, false], [false, true], [false, true]])
    }
    expect(over({ kind: 'problem', problem: { kind: 'unavailable' } })).toEqual([false, true])
    expect(over({ kind: 'saved', code: 'MATERIAL', ticks: 'saved' })).toEqual([false, true])
  })

  it('in Italian and in Urdu too', () => {
    for (const locale of ['it', 'ur'] as const) {
      const words = messagesFor(locale, ['floor-help'])['floor-help'] as Readonly<Record<string, unknown>>
      const [hurtLine, hurtWaits] = ['hurtLine', 'hurtWaits'].map((key) => String(words[`six.${key}`])) as [string, string]
      expect(hurtWaits, locale).not.toBe(hurtLine)
      const html = renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale, children: createElement(View, { model: base('no-network') }) })))
      expect([html.includes(hurtLine), html.includes(hurtWaits)], locale).toEqual([false, true])
    }
  })
})

describe('a request that hangs is given up', () => {
  const hangs = { get: (_path: string, options?: { signal?: AbortSignal }) => new Promise((_, reject) => options?.signal?.addEventListener('abort', () => reject(new TypeError('given up')))), request: () => new Promise(() => undefined) } as never
  it('a read and a write with a limit end as "no answer", so the page goes on and an act that can wait is kept', async () => {
    expect(await floorRead(hangs, '/x', { schema: z.unknown(), limitMs: 20 })).toMatchObject({ ok: false })
    expect(await floorWrite(hangs, 'POST', '/x', { schema: z.unknown(), limitMs: 20 })).toMatchObject({ ok: false })
  })
})
