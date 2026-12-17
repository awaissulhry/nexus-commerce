import { HELD_LOT_FIELDS, INSPECTION_FILTERS, RELEASE_FIELDS } from '@nexus/factory-domain/views/filters/lists/quality'
import { parseTerm } from '@nexus/factory-domain/views/filters/term'
import { addressBar, termOfAddress, valuesIn, withoutField, withOlder } from '../../../list-frame/filters/model'
import { KINDS, viewJoins, type Kind } from './depth/model'
import { viewFromAddress, viewKind, type View } from './model'

/**
 * N33 — the filter bar of Inspections. One term (`?f=`) stands over the page's three grids: every inspection (final, incoming and in-line
 * rows), the releases taken back, and the lots on hold. A grid offers the fields its rows have; a field only some rows have (an
 * incoming lot names a supplier and no customer) lists those rows, and the page says which.
 */

export interface InspectionsAddress {
  readonly view: View
  /** The release open in its window (`?open=`). */
  readonly open: string | null
  readonly f: string
}

type FieldKey = (typeof INSPECTION_FILTERS)['fields'][number]['key']
const FIELDS = INSPECTION_FILTERS.fields.map((field) => field.key) as readonly FieldKey[]

/** What each kind of row can answer. */
const KIND_FIELDS: Readonly<Record<Kind, readonly FieldKey[]>> = {
  FINAL: FIELDS.filter((key) => key !== 'supplier'),
  INCOMING: ['kind', 'status', 'supplier', 'due', 'decided', 'site'],
  INLINE: FIELDS.filter((key) => key !== 'supplier' && key !== 'inspector'),
}

const EVERY_STATE = ['OPEN', 'PASSED', 'AMBER', 'FAILED', 'CANCELLED']

export const INSPECTION_BAR = addressBar<typeof INSPECTION_FILTERS, InspectionsAddress>(INSPECTION_FILTERS, {
  views: {
    key: 'view',
    field: 'status',
    states: { open: 'OPEN' },
    all: 'all',
    base: 'all',
    excludes: {
      overdue: ['PASSED', 'AMBER', 'FAILED', 'CANCELLED'],
      waiting: ['OPEN', 'AMBER', 'FAILED', 'CANCELLED'],
      failed: ['OPEN', 'PASSED', 'AMBER', 'CANCELLED'],
      amended: ['OPEN', 'AMBER', 'CANCELLED'],
      mine: ['AMBER'],
      reversed: EVERY_STATE,
      lots: EVERY_STATE,
    },
  },
})

/** The page's address; the older kind chip (`?kind=incoming`) and a customer's link (`?party=`) are read into the bar. */
export function addressOf(params: { get(name: string): string | null } | null | undefined): InspectionsAddress {
  const kind = { incoming: 'INCOMING', inline: 'INLINE', final: 'FINAL' }[params?.get('kind') ?? '']
  return { view: viewFromAddress(params), open: params?.get('open') ?? null, f: withOlder(INSPECTION_FILTERS, termOfAddress(params), { kind, customer: params?.get('party') }) }
}

export function addressText(address: InspectionsAddress): string {
  const query = new URLSearchParams()
  if (address.view !== 'all') query.set('view', address.view)
  if (address.f) query.set('f', address.f)
  if (address.open) query.set('open', address.open)
  const text = query.toString()
  return text ? `?${text}` : ''
}

const gridFields = (view: View): readonly FieldKey[] => {
  const grid = viewKind(view)
  if (grid === 'releases') return RELEASE_FIELDS
  if (grid === 'lots') return HELD_LOT_FIELDS
  return viewJoins(view) ? FIELDS : KIND_FIELDS.FINAL.filter((key) => key !== 'kind')
}
const asks = (term: string, key: FieldKey): boolean => parseTerm(term).clauses.some((clause) => clause.key === key)

/** A tile or the Rows menu picks a view: the bar keeps what the view's rows can answer (a pressed tile never opens on a filter it has no field for). */
export function pressed(address: InspectionsAddress, view: View): InspectionsAddress {
  const next = { ...address, ...INSPECTION_BAR.view(address, view) }
  return { ...next, f: FIELDS.filter((key) => !gridFields(view).includes(key)).reduce<string>(withoutField, next.f) }
}

/** What a tile counts under: exactly the rows its press shows. */
export const tileTerm = (address: InspectionsAddress, view: View): string | undefined => pressed(address, view).f || undefined

/** The fields this grid does not offer: its rows have none of them (one already asked stays, so it can be taken out). */
export const hiddenFields = (view: View, term: string, oneSite: boolean): readonly string[] => FIELDS.filter((key) => ((oneSite && key === 'site') || !gridFields(view).includes(key)) && !asks(term, key))

/** The kinds of rows that have everything this term asks: the others would find none, so they are not read. */
export function kindsOf(term: string): readonly Kind[] {
  const picked = valuesIn(INSPECTION_FILTERS, term, 'kind')
  return KINDS.filter((kind) => (picked.length === 0 || picked.includes(kind)) && FIELDS.every((key) => KIND_FIELDS[kind].includes(key) || !asks(term, key)))
}

/** The kinds the filters leave out although nobody asked to: null when none is. */
export function kindsLeft(term: string, seen: readonly Kind[]): readonly Kind[] | null {
  const picked = valuesIn(INSPECTION_FILTERS, term, 'kind')
  const wanted = seen.filter((kind) => picked.length === 0 || picked.includes(kind))
  const left = wanted.filter((kind) => kindsOf(term).includes(kind))
  return left.length === wanted.length ? null : left
}

/** The sites the bar asks, else the page's own. */
export const sitesOf = (term: string, siteIds: readonly string[]): readonly string[] => {
  const picked = valuesIn(INSPECTION_FILTERS, term, 'site')
  return picked.length > 0 ? picked : siteIds
}

/** The lots on hold are a list of their own (Compliance › Lots shares it): the two fields they have, as its plain terms. Null: no lot answers. */
export function heldLotsQuery(term: string): { supplierIds?: readonly string[]; siteIds?: readonly string[] } | null {
  if (FIELDS.some((key) => !(HELD_LOT_FIELDS as readonly string[]).includes(key) && asks(term, key))) return null
  const [suppliers, sites] = [valuesIn(INSPECTION_FILTERS, term, 'supplier'), valuesIn(INSPECTION_FILTERS, term, 'site')]
  return { ...(suppliers.length > 0 ? { supplierIds: suppliers } : {}), ...(sites.length > 0 ? { siteIds: sites } : {}) }
}
