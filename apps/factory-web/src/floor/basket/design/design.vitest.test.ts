import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { basketDesignSchema } from './api'
import { DesignBody, type DesignWindowModel } from './view/DesignWindowView'

/** The design page of a basket says what to make: the design of its own line, big; its size, or "Made to measure". Made-up data. */

const read = (change: Record<string, unknown> = {}) =>
  basketDesignSchema.parse({
    bundleId: 'b1',
    code: 'BN-NZ-0001J1-1',
    product: 'Race suit (made up)',
    label: 'Race suit (made up)',
    design: { fileId: 'f1', src: 'https://example.com/red.pdf', expiresAt: null, contentType: 'application/pdf', of: 'LINE', since: null },
    toMeasure: null,
    front: null,
    back: null,
    measurements: [],
    details: { product: 'Race suit (made up)', material: 'Red', size: '52', pieces: 1 },
    ...change,
  })
const body = (model: Partial<DesignWindowModel>, design = read(), locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) } as never, createElement(DesignBody, { model: { title: 'Design page', locale, load: { state: 'ready', design }, ...model }, onAction: () => undefined }))).replaceAll('<!-- -->', '')
const PAGES = { count: 3, drawn: ['data:image/png;base64,one', 'data:image/png;base64,two', 'data:image/png;base64,three'] }

describe('the design page of a basket', () => {
  it('shows the first page of the line’s own PDF, how many pages it has, and opens them all with one tap', () => {
    const first = body({ pages: PAGES })
    expect(first).toContain('base64,one')
    expect(first).not.toContain('base64,two')
    expect(first).toContain('3 pages')
    expect(first).toContain('Open it all')
    const all = body({ pages: PAGES, whole: true })
    for (const page of PAGES.drawn) expect(all).toContain(page)
    // No shirt marks beside a real design.
    expect(first).not.toContain('lucide-shirt')
  })

  it('one page: no button that opens nothing more', () => {
    expect(body({ pages: { count: 1, drawn: ['data:image/png;base64,one'] } })).not.toContain('Open it all')
  })

  it('says since when the design is new', () => {
    expect(body({ pages: PAGES, since: '10:20' })).toContain('New design since 10:20')
    expect(body({ pages: PAGES, since: null })).not.toContain('New design since')
  })

  it('made to measure: never "size 52" in big letters, no table of a size, and where the measures are', () => {
    const design = read({ toMeasure: { paper: true } })
    const html = body({ pages: PAGES }, design)
    expect(html).toContain('<strong>Made to measure</strong>')
    expect(html).toContain('the measurements are on the paper in the basket.')
    expect(html).not.toContain('<strong><bdi>52</bdi></strong>')
    expect(html).toContain('Made to measure (the order says 52)')
    expect(body({ pages: PAGES }, read({ toMeasure: { paper: false } }))).toContain('look for the paper with the measurements.')
    expect(body({ pages: PAGES }, design, 'it')).toContain('Su misura')
  })

  it('a picture that is not the line’s own says so; nothing at all says so too', () => {
    expect(body({ pages: PAGES }, read({ design: { ...read().design!, of: 'ORDER' } }))).toContain('This is the picture of the order.')
    expect(body({ pages: null }, read({ design: null }))).toContain('There is no design here. Ask your team leader.')
    expect(body({ pages: null })).toContain('This design does not open here.')
    // Each way out has the same button: the store may have it a minute later.
    expect(body({ pages: null })).toContain('Try again')
    const gone = body({ pages: 'gone' })
    expect(gone).toContain('This design is not here. Look at the paper page.')
    expect(gone).toContain('Try again')
    expect(body({ pages: 'gone' }, read(), 'it')).toContain('Questo disegno non è qui.')
  })
})
