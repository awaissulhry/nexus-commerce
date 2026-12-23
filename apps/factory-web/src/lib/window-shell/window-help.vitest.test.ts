import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../floor-words/provider'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { WindowHelpContext } from './window-help'
import { helpDoor } from '../../floor/frame/help-door'
import { FLOOR_NAMESPACES } from '../../floor/tasks/routes'

/** Nobody closes a window first to get help. */

const drawn: Record<string, unknown>[] = []
vi.mock('@nexus/ui/components', async (original) => ({
  ...(await original<typeof import('@nexus/ui/components')>()),
  Modal: (props: { headerActions?: ReactNode; children?: ReactNode }) => {
    drawn.push(props)
    return createElement('div', null, props.headerActions, props.children)
  },
}))
const { Modal } = await import('../i18n/ds-parts')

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
