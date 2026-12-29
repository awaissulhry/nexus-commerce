import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { endMessage } from './standing'
import { useEndUndo, type Ended } from './use-end-undo'

/** What an ended order says at the foot of the page: with Undo while the server can take it back, plain when nothing can. Made-up numbers. */
const h = vi.hoisted(() => ({ api: {}, end: vi.fn(), doneWithUndo: vi.fn(), toast: vi.fn() }))
vi.mock('../../../../../lib/session/context', () => ({ useOfficeApi: () => h.api }))
vi.mock('../../../../../lib/undo/use-undo', () => ({ useUndo: () => ({ doneWithUndo: (ask: unknown) => (h.doneWithUndo(ask), { end: h.end }) }) }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: h.toast }) }))

const say = (ended: Ended) => {
  let tell: ((ended: Ended) => void) | null = null
  const Page = () => ((tell = useEndUndo()), null)
  renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['order-record-flow']) }, createElement(Page)))
  tell!(ended)
}
beforeEach(() => vi.clearAllMocks())

it('a cancel that can be taken back: the message with its Undo, and it goes when the act is taken back another way', () => {
  say({ kind: 'CANCEL', id: 'order-1', number: 'SO-1' })
  expect(h.doneWithUndo).toHaveBeenCalledWith(expect.objectContaining({ message: 'SO-1 is cancelled.' }))
  expect(h.toast).not.toHaveBeenCalled()
  endMessage('CANCEL', 'order-1')
  expect(h.end).toHaveBeenCalledTimes(1)
})

it('a cancel for good: the same words, and no Undo that the server would refuse', () => {
  say({ kind: 'CANCEL', id: 'order-2', number: 'SO-2', forGood: true })
  expect(h.toast).toHaveBeenCalledWith('SO-2 is cancelled.', 'success')
  expect(h.doneWithUndo).not.toHaveBeenCalled()
})
