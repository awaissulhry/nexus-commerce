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

describe('a request that hangs is given up', () => {
  const hangs = { get: (_path: string, options?: { signal?: AbortSignal }) => new Promise((_, reject) => options?.signal?.addEventListener('abort', () => reject(new TypeError('given up')))), request: () => new Promise(() => undefined) } as never
  it('a read and a write with a limit end as "no answer", so the page goes on and an act that can wait is kept', async () => {
    expect(await floorRead(hangs, '/x', { schema: z.unknown(), limitMs: 20 })).toMatchObject({ ok: false })
    expect(await floorWrite(hangs, 'POST', '/x', { schema: z.unknown(), limitMs: 20 })).toMatchObject({ ok: false })
  })
})
