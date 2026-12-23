import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { WindowHelpContext } from '../../lib/window-shell/window-help'
import { helpDoor } from '../frame/help-door'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import type { CallForMe } from './api'
import { hurtAbove, nextUp, type SentAnswers } from './model'

/** Under an open window nobody misses a person hurt, and nobody closes a window first to get help. Made-up calls. */

const drawn: Record<string, unknown>[] = []
vi.mock('@nexus/ui/components', async (original) => ({
  ...(await original<typeof import('@nexus/ui/components')>()),
  Modal: (props: { headerActions?: ReactNode; children?: ReactNode }) => {
    drawn.push(props)
    return createElement('div', null, props.headerActions, props.children)
  },
}))
const { Modal } = await import('../../lib/i18n/ds-parts')

const call = (id: string, extra: Partial<CallForMe> = {}): CallForMe => ({
  id,
  status: 'SENT',
  type: { code: 'SAFETY', kind: 'OTHER', labelIt: 'x', labelEn: 'x', labelI18n: {} },
  group: null,
  hurt: true,
  place: { told: 'NEAR', name: 'Stitching', maybe: null },
  basket: null,
  note: null,
  by: 'Seed Caller',
  device: null,
  sentAt: new Date(0).toISOString(),
  escalated: false,
  mine: false,
  here: false,
  again: false,
  before: null,
  comers: [],
  rung: 0,
  closed: null,
  emergency: null,
  ...extra,
})
const none: ReadonlySet<string> = new Set()

describe('a call for a person hurt under an open window', () => {
  it('comes up above it; with no window the card on the page is enough; another call never comes up', () => {
    const above = hurtAbove([call('a')], {}, {}, none)
    expect([above.list.length, above.waits]).toEqual([1, true])
    expect(nextUp(false, true, above)).toBe(true)
    expect(nextUp(false, false, above)).toBe(false)
    expect(hurtAbove([call('b', { hurt: false })], {}, {}, none)).toEqual({ list: [], waits: false })
  })

  it('stays after "I am coming", for it says where to go; a call answered before a window opened does not come up; put away, it goes', () => {
    const coming: SentAnswers = { a: { step: 'ON_THE_WAY', ticks: 'recorded' } as SentAnswers[string] }
    const answered = hurtAbove([call('a')], coming, {}, none)
    expect([answered.list.length, answered.waits]).toEqual([1, false])
    expect([nextUp(true, true, answered), nextUp(false, true, answered)]).toEqual([true, false])
    expect(nextUp(true, true, hurtAbove([call('a')], {}, {}, new Set(['a'])))).toBe(false)
    // The next person hurt comes up again.
    expect(nextUp(false, true, hurtAbove([call('a'), call('c')], {}, {}, new Set(['a'])))).toBe(true)
  })
})

describe('Help in the head of a window', () => {
  afterEach(() => helpDoor.stand(() => undefined)())
  const words = messagesFor('en', FLOOR_NAMESPACES)
  const draw = (props: object, help = true) =>
    renderToString(
      createElement(I18nProvider, { locale: 'en', messages: words }, createElement(FloorWordsProvider, { locale: 'en', children: createElement(WindowHelpContext.Provider, { value: help ? () => createElement('b', null, 'HELP') : null }, createElement(Modal, { open: true, onClose: () => undefined, title: 'Counts', children: 'body', ...props })) })),
    )

  it('stands in every window of the floor, not in a window about help, and in none of the office', () => {
    expect(draw({})).toContain('HELP')
    expect(draw({ headerActions: 'own' })).toMatch(/own.*HELP/)
    expect(draw({ help: false })).not.toContain('HELP')
    expect(draw({}, false)).not.toContain('HELP')
    // The design system's window gets no word of it.
    expect(Object.keys(drawn.at(-1)!)).not.toEqual(expect.arrayContaining(['help']))
    expect(Object.keys(drawn.at(-1)!)).not.toEqual(expect.arrayContaining(['headerActions']))
  })

  it('a basket opens its help above the window, which stays; any other page closes the window first', () => {
    const did: string[] = []
    const leaveBasket = helpDoor.stand(() => void did.push('help'), { above: true })
    expect(helpDoor.fromWindow(() => void did.push('closed'))).toBe(true)
    expect(did).toEqual(['help'])
    leaveBasket()
    expect(helpDoor.fromWindow(() => void did.push('closed'))).toBe(false)
    expect(did).toEqual(['help', 'closed'])
  })
})
