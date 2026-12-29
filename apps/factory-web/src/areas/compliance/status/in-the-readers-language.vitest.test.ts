import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { handOverRefusal } from '../../warehouse/shipments/end-of-day/model'
import { writeProblem } from '../../warehouse/shipments/model'
import { stoppedOf, stoppedWords } from '../../warehouse/leaving/model'
import { designScreen } from './fixtures'
import { reasonOf } from './model'

/** What Compliance stops is said in the reader's language wherever it stands: the board, a cell, the refusals, a shipment's door. The server has both. */
vi.mock('@nexus/ui/patterns', async (original) => {
  const { createElement: e } = await import('react')
  const DetailModal = ({ open, title, children }: { open: boolean; title?: unknown; children?: unknown }) => (open ? e('div', { role: 'dialog' }, title as never, children as never) : null)
  return { ...(await original<object>()), DetailModal }
})
const drawn = (id: string, locale: Locale): string => {
  const item = designScreen.cases.find((entry) => entry.id === id)!
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(designScreen.view as unknown as ComponentType<{ model: unknown }>, { model: item.model })))
}
/** The server's English sentences of the made-up board. */
const ENGLISH = /has no issued|No valid certificate|No economic operator is named|has no French text|ends on 08|Issue the (document|user information)|A person checks the lots|cannot be released|Only for market/

describe('the stops of Compliance on the pages', () => {
  it.each(['board', 'cell'])('%s: Italian for an Italian reader, the stored English for an English one', (id) => {
    expect(drawn(id, 'en')).toMatch(ENGLISH)
    expect(drawn(id, 'it')).not.toMatch(ENGLISH)
    expect(drawn(id, 'it')).toMatch(/nota informativa non è emessa in tedesco/)
  })
  it('a reason a person wrote stays as written', () => {
    expect(reasonOf({ reason: 'The new certificate comes on Monday', said: null }, 'it')).toBe('The new certificate comes on Monday')
    expect(reasonOf({ reason: 'x', said: { en: 'No certificate.', it: 'Nessun certificato.' } }, 'it')).toBe('Nessun certificato.')
  })
  it('a shipment the law holds: the door, the hand-over and the shipment’s own page', () => {
    const words = { en: 'Shipment SH-1 cannot leave.', it: 'La spedizione SH-1 non può partire.' }
    const stop = new ApiError('conflict', 409, 'invalid_state', words.en, null, [{ path: 'gate/DOC-LANGUAGE', message: words.en, words }])
    for (const locale of ['it', 'en'] as const) {
      expect(stoppedWords(stoppedOf(stop), (key) => key, locale)).toBe(words[locale])
      expect(handOverRefusal(stop, locale)).toMatchObject({ params: { what: words[locale] } })
      expect(writeProblem(stop, locale).detail).toBe(words[locale])
    }
  })
})
