import { REGISTER_VIEW } from '@nexus/factory-domain/compliance/register/permissions'
import { REGISTER_KINDS, REGISTER_RISKS } from '@nexus/factory-domain/compliance/register/rules'
import { EXPORT_LIMITS } from '@nexus/factory-domain/views/exports'
import { REGISTER_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { REGISTER_LIST_VIEWS } from '../../../modules/compliance/register/contract'
import { listEntries, type ListQuery } from '../../../modules/compliance/register/register'
import { barTermWith, defineExportSource, dayOfRow, type FileClock } from '../source'

/**
 * Compliance › PPE register (SCR-113, `/compliance/register`): the export of the register as the screen shows it. The
 * address is the list's own (apps/factory-web areas/compliance/register model.ts addressState): `?view=` (VIEWS), the filter
 * bar's `f` (N33, REGISTER_FILTERS), the search `q`, and an older link's `?kind=`, `?risk=` (a view's own risk wins) and
 * `?status=OPEN|CLOSED`; nothing: every entry. Read through the module's listEntries
 * (compliance.register.view, its companies), newest report first; the list has no cursor: one read of every row. No
 * money. The reporter is the customer or supplier who reported it.
 */

type Row = Awaited<ReturnType<typeof listEntries>>['entries'][number]
type Query = Omit<ListQuery, 'limit'>

const VIEWS = ['all', 'open', 'closed', ...REGISTER_LIST_VIEWS] as const
type View = (typeof VIEWS)[number]
/** The views that choose the risk themselves. */
const RISK_VIEWS: readonly View[] = ['risk', 'assessing', 'notices']

/** Every row of the view in one read (no cursor): more than the file holds is refused by the engine. */
const ALL_ROWS = EXPORT_LIMITS.maxRows + 1

const dayOf = (iso: string | null, row: Row, clock: FileClock | undefined): { day: string } | null => (iso ? { day: dayOfRow(clock, iso, row) } : null)

export const register = defineExportSource<Query, Row>({
  listKey: 'compliance.register',
  permission: REGISTER_VIEW,
  query(address) {
    const asked = address.get('view') ?? ''
    const status = address.get('status')
    const risk = address.get('risk')
    let view: View = 'all'
    if ((VIEWS as readonly string[]).includes(asked)) view = asked as View
    else if (status === 'OPEN') view = risk === 'YES' ? 'risk' : risk === 'ASSESSING' ? 'assessing' : 'open'
    else if (status === 'CLOSED') view = 'closed'
    const known = (values: readonly string[], value: string | null) => (value !== null && values.includes(value) ? value : null)
    const f = barTermWith(address, REGISTER_FILTERS, {
      status: view === 'open' ? 'OPEN' : view === 'closed' ? 'CLOSED' : null,
      kind: known(REGISTER_KINDS, address.get('kind')),
      risk: RISK_VIEWS.includes(view) ? null : known(REGISTER_RISKS, risk),
    })
    const q = address.get('q')?.trim()
    return { ...(view === 'all' || view === 'open' || view === 'closed' ? {} : { view }), ...(f ? { f } : {}), ...(q ? { q } : {}) }
  },
  async read(caller, query) {
    const { entries } = await listEntries(caller, { ...query, limit: ALL_ROWS })
    return { rows: entries, next: null }
  },
  columns: {
    entry: { value: (row) => row.reference },
    kind: { value: (row, words) => words(`kind.${row.kind}`) },
    style: { value: (row) => [row.style.code, row.style.name].filter(Boolean).join(' · ') || null },
    concern: {
      value: (row, words) => {
        if (row.batchNumbers.length > 0) return `${words('list.concern.batch')}: ${row.batchNumbers.join(', ')}`
        if (row.serials.length > 0) return `${words('list.concern.serial')}: ${row.serials.join(', ')}`
        return words('list.noGarments')
      },
    },
    reporter: { value: (row) => row.party?.name ?? null },
    risk: { value: (row, words) => words(`risk.${row.risk}`) },
    source: { value: (row, words) => words(row.source ? `source.${row.source.type}` : 'source.none') },
    status: { value: (row, words) => words(`status.${row.status}`) },
    informed: { value: (row, words, clock) => dayOf(row.distributorsInformedAt, row, clock) ?? (row.status === 'OPEN' ? words('list.notYet') : null) },
    authority: { value: (row, _words, clock) => (row.authorityNotifiedAt ? (row.authorityReference ? `${dayOfRow(clock, row.authorityNotifiedAt, row)} · ${row.authorityReference}` : dayOf(row.authorityNotifiedAt, row, clock)) : null) },
  },
  words: {
    it: {
      'kind.COMPLAINT': 'Reclamo',
      'kind.NON_CONFORMITY': 'Non conformità',
      'kind.RECALL': 'Richiamo',
      // B-W2b-260
      'kind.WITHDRAWAL': 'Ritiro dal mercato',
      'kind.AUTHORITY_REQUEST': "Richiesta dell'autorità",
      'risk.NO': 'Nessun rischio',
      'risk.ASSESSING': 'In valutazione',
      'risk.YES': 'Possibile rischio',
      'status.OPEN': 'Aperta',
      'status.CLOSED': 'Chiusa',
      'source.none': 'Aggiunta a mano',
      'source.QualityReleaseReversal': 'Un rilascio annullato',
      'source.QualityRelease': 'Un rilascio',
      'source.Inspection': "Un'ispezione",
      'source.Shipment': 'Una spedizione',
      'source.LabResult': 'Un risultato di laboratorio (Cr VI)',
      'source.Nonconformance': 'Una non conformità (NCR)',
      'source.Complaint': 'Un reclamo del cliente',
      // B-W2b-260
      'source.AuthorityRequest': "Una richiesta dell'autorità",
      'list.noGarments': 'Nessun lotto o matricola indicati',
      'list.concern.batch': 'Numeri di lotto',
      'list.concern.serial': 'Matricole',
      'list.notYet': 'Non ancora',
    },
    en: {
      'kind.COMPLAINT': 'Complaint',
      'kind.NON_CONFORMITY': 'Non-conformity',
      'kind.RECALL': 'Recall',
      // B-W2b-260
      'kind.WITHDRAWAL': 'Withdrawal',
      'kind.AUTHORITY_REQUEST': 'Authority request',
      'risk.NO': 'No risk',
      'risk.ASSESSING': 'Being assessed',
      'risk.YES': 'May present a risk',
      'status.OPEN': 'Open',
      'status.CLOSED': 'Closed',
      'source.none': 'Added by hand',
      'source.QualityReleaseReversal': 'A release taken back',
      'source.QualityRelease': 'A release',
      'source.Inspection': 'An inspection',
      'source.Shipment': 'A shipment',
      'source.LabResult': 'A lab result (Cr VI)',
      'source.Nonconformance': 'A nonconformance (NCR)',
      'source.Complaint': 'A customer complaint',
      // B-W2b-260
      'source.AuthorityRequest': 'An authority request',
      'list.noGarments': 'No batch or serial named',
      'list.concern.batch': 'Batch numbers',
      'list.concern.serial': 'Serials',
      'list.notYet': 'Not yet',
    },
  },
})
