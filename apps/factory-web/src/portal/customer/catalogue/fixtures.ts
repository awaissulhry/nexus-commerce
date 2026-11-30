import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { Locale } from '../../../lib/i18n/locales'
import { at, catalogueRead, orderingWords, PREFIX, shellOf } from '../neworder/design-data'
import { catalogueStartHref } from '../neworder/request-model'
import { OrderingCase, type OrderingCaseBuilder } from '../neworder/view/OrderingCase'
import { catalogueBandOf } from './band'
import type { CatalogueViewModel } from './view/CatalogueView'

/**
 * SCR-226 › the customer's Products (design portal.customer.catalogue: sec:styles; B-W2b-194), MADE-UP data only: the two cards
 * (owr-s4-6b P6: no search, no filter chips, no Cards | List), nothing open yet, loading, a failed read, a role without prices, a
 * colleague who may not order, no connection, "Catalogue updated · Show", the "A new design" window (P8), and the page for a person
 * without it. owr-s4-19 (A13; prototype prod.js:146-150: no window, no sheet door): no style detail and its states any more.
 */

type Over = Partial<CatalogueViewModel>

function page(build: (locale: Locale) => Over = () => ({}), startHeld: string | null = null): OrderingCaseBuilder {
  return (locale) => {
    const words = orderingWords(locale)
    const over = build(locale)
    const read = over.read === undefined ? catalogueRead() : over.read
    const view: CatalogueViewModel = {
      state: 'ready',
      read,
      prefix: PREFIX,
      addHeld: startHeld,
      offlineSince: null,
      updated: false,
      ...over,
    }
    const band = catalogueBandOf({ words, start: catalogueStartHref(PREFIX) /* B-TH-304 */, startHeld: view.addHeld ? words.t(view.addHeld) : null })
    return { shell: shellOf(locale, band, '/catalogue'), body: { kind: 'catalogue', model: view } }
  }
}

export const designScreen = defineDesignScreen<OrderingCaseBuilder>({
  screen: 'SCR-226',
  title: 'Catalogue (portal.customer.catalogue)',
  view: OrderingCase,
  cases: [
    { id: 'cards', label: 'Your designs │ The factory’s range: the two cards', model: page(), note: 'owr-s4-6b P6 (prototype prod.js:146-152): two cards only — no search (the top bar has it), no filter chips, no Cards | List. Each card: picture, name, type · sizes, the “from” price (price grain), Order it… / Order it again….' },
    { id: 'empty', label: 'No products open yet', model: page(() => ({ read: { ...catalogueRead({ styles: [] }), total: 0, facets: { categories: [], seasons: [], ppe: [], ownLabel: 0, openRange: 0 } } })), note: 'Both cards say “Nothing here yet.” (the design); “Ask a question” stays in the band’s ⋯.' },
    { id: 'new-design', label: 'A new design… (the window)', model: page(() => ({ newDesign: { name: 'Race suit 2027, blue', kind: 'suit', busy: false, problem: null } })), note: 'owr-s4-6b P8 (prototype prod.js:153-158): its name, Type as six chips (owr-s4-11: Molded part too), the note on the mockup; Cancel · Ask the factory (a draft order with the new design as its one line, then opened).' },
    { id: 'new-design-empty', label: 'A new design… with no name yet', model: page(() => ({ newDesign: { name: '', kind: 'jacket', busy: false, problem: null } })), note: 'owr-s4-11 (look SP-P8): “Ask the factory” stays solid; a press says “Type the name of the product first.” at the name field.' },
    { id: 'new-design-no-name', label: 'A new design… pressed with no name', model: page(() => ({ newDesign: { name: '', kind: 'jacket', busy: false, problem: 'newDesign.nameFirst' } })), note: 'owr-s4-11 (look SP-P8, prototype prodNew sayBad): the refusal at the name field.' },
    { id: 'loading', label: 'Loading', model: page(() => ({ state: 'loading', read: null })) },
    { id: 'error', label: 'The catalogue could not be read', model: page(() => ({ state: 'error', read: null })), note: 'Never drawn as an empty catalogue.' },
    { id: 'no-prices', label: 'A colleague without prices', model: page(() => ({ read: catalogueRead({}, false) })), note: 'No price anywhere (the cards draw no price chip).' },
    { id: 'may-not-order', label: 'A colleague who may not order (designer)', model: page(() => ({ read: catalogueRead({}, false) }), 'held.mayNotOrder'), note: '“Order it…” and the band’s primary held with the reason.' },
    { id: 'offline', label: 'No connection', model: page(() => ({ offlineSince: at(-1) }), 'held.offline') },
    { id: 'updated', label: 'Catalogue updated · Show', model: page(() => ({ updated: true })), note: 'Prices or styles changed since the page was read: nothing moves until Show.' },
    {
      id: 'no-access',
      label: 'Not part of the person’s access',
      model: (locale) => ({ shell: shellOf(locale, { title: orderingWords(locale).t('catalogue.title') }, '/catalogue'), body: { kind: 'noAccess', admins: ['Paolo Esempio'] } }),
      note: 'A typed or old address (a supplier, a role without the catalogue): who to ask, and Home.',
    },
  ],
})
