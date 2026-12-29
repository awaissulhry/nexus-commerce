import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../../routes'
import { designScreen } from '../fixtures'
import type { ReturnsInViewModel } from './ReturnsInView'

/** A photo of a return that did not reach the office waits on the tablet: the person sees it wherever they stand, and sends it again with one press. Made-up data. */

function drawn(id: string, over: Partial<ReturnsInViewModel> = {}, locale: 'en' | 'it' = 'en'): string {
  const found = designScreen.cases.find((entry) => entry.id === id)
  if (!found) throw new Error(`no such case: ${id}`)
  const page = createElement(designScreen.view as never, { model: { ...found.model, ...over }, onAction: () => {}, onFrame: () => {} } as never)
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [...FLOOR_NAMESPACES]) } as never, page))
}

describe('a photo that did not reach the office', () => {
  it('is offered again at the grades, at the place, at the end, and at the next return', () => {
    for (const id of ['grade-used', 'route', 'done', 'scan']) {
      expect(drawn(id, { photosFailed: 1 }), id).toContain('Send the photo again')
      expect(drawn(id), id).not.toContain('Send the photo')
    }
    expect(drawn('scan-photos')).toContain('2 photos have not reached the office. They go by themselves, whatever page is open. Do not close the app before.')
    expect(drawn('scan-photos', {}, 'it')).toContain('Manda di nuovo le foto')
  })

  it('that will never go says why, and one press removes it', () => {
    const page = drawn('photos-refused')
    for (const said of ['1 photo cannot be opened. Take it again.', 'does not take 2 photos any more', 'Remove it', 'Remove them']) expect(page, said).toContain(said)
    expect(page).not.toContain('Send the photo')
  })

  it('waits for the network, and says so', () => {
    expect(drawn('done-photos', { online: false })).toContain('Needs the network')
  })
})
