import { holds } from '@nexus/factory-domain/core/permissions'
import { QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { QUALITY_INCOMING_VIEW } from '@nexus/factory-domain/quality/incoming/permissions'
import { QUALITY_INPROCESS_VIEW } from '@nexus/factory-domain/quality/inprocess/permissions'
import { EXPORT_LIMITS, instantText } from '@nexus/factory-domain/views/exports'
import { INSPECTION_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeOf } from '../../../modules/quality/final/access'
import { listInspections } from '../../../modules/quality/final/lists'
import { listReleases } from '../../../modules/quality/final/releases'
import { listIncoming } from '../../../modules/quality/incoming/views'
import { listChecks } from '../../../modules/quality/inprocess/reads'
import { heldLotsBar } from '../../../modules/quality/inspections-bar'
import { listLots } from '../../../modules/quality/lab/lots'
import { barTermWith, defineExportSource, /* B-PR-09 */ partyTerm } from '../source'

/**
 * Quality › Inspections (SCR-075, `/quality/inspections`): the export of the list as the screen shows it. The page draws
 * ONE list frame at a time (apps/factory-web areas/quality/inspections view/InspectionsView.tsx), chosen by its view, so
 * all three share the page's list key and this source follows the view the same way (model.ts viewFromAddress):
 *   `?view=all|open`                      every kind the person may read, newest first: final inspections (listInspections), and N33 the
 *                                         incoming lots (listIncoming, quality.incoming.view) and in-line checks (listChecks,
 *                                         quality.inprocess.view; every site the person reads) the screen lists with them
 *   `?view=mine|overdue|waiting|failed|amended`  final inspections only (`assigned=me`, `overdue` (B-W2b-17), `waitingRelease`,
 *                                         `failedUndecided`, N33 `amended`), or a link's own terms `?status=OPEN`, `?assigned=me`,
 *                                         `?overdue=true`, `?waitingRelease=true`, `?failedUndecided=true`, `?amended=true`
 *   `?view=reversed` (or `?reversed=true`) the releases with garments taken back (listReleases `reversed`)
 *   `?view=lots`                          the material lots on hold (listLots `onHold`; quality.lots.view's scope)
 * Nothing: every inspection. The lists have no cursor: the screen reads up to 200 rows, the file every row (one read).
 * The Due column (B-W2b-17) writes the due time, "· Overdue" when an open inspection is past it.
 * No money. People: who signed or released is said as "you", "at the bench" or "in the office" (never a name in a list,
 * Owner answer W1); an assignee who is an office user is named as the screen names them.
 * B-PR-09 (the brand wall): the lists' own wall (B-PR-06: an inspection, a check or a release only of a work order whose customer is
 * reached).
 * N33: the filter bar (`?f=`, `quality.inspections`) and its older terms (`?party=` or the API's `partyId`: a malformed one is refused;
 * `?kind=incoming|inline|final`) are ONE term, which each read answers itself.
 */

type InspectionRow = Awaited<ReturnType<typeof listInspections>>['inspections'][number]
type ReleaseRow = Awaited<ReturnType<typeof listReleases>>['releases'][number]
type LotRow = Awaited<ReturnType<typeof listLots>>['lots'][number]

type IncomingRow = Awaited<ReturnType<typeof listIncoming>>['items'][number]
type InlineRow = Awaited<ReturnType<typeof listChecks>>['checks'][number]

type Row =
  | { readonly kind: 'inspections'; readonly me: string; readonly row: InspectionRow }
  | { readonly kind: 'incoming'; readonly row: IncomingRow }
  | { readonly kind: 'inline'; readonly row: InlineRow }
  | { readonly kind: 'releases'; readonly me: string; readonly row: ReleaseRow }
  | { readonly kind: 'lots'; readonly row: LotRow }

type Query = { /** N33: the bar's term, the older terms read into it. */ readonly f?: string | undefined } & (
  | { readonly kind: 'inspections'; /** The incoming and in-line rows are listed too (Every inspection, Open). */ readonly joined?: true; readonly status?: 'OPEN'; readonly waitingRelease?: boolean; readonly failedUndecided?: boolean; readonly assigned?: 'me'; readonly overdue?: boolean; readonly amended?: boolean }
  | { readonly kind: 'releases' }
  | { readonly kind: 'lots' }
)

const VIEWS = ['all', 'open', 'mine', 'overdue', 'waiting', 'failed', 'amended', 'reversed', 'lots'] as const
type View = (typeof VIEWS)[number]

/** The view of an address, as the screen reads it. */
function viewOf(address: URLSearchParams): View {
  const asked = address.get('view')
  if (asked && (VIEWS as readonly string[]).includes(asked)) return asked as View
  if (address.get('failedUndecided') === 'true') return 'failed'
  if (address.get('assigned') === 'me') return 'mine'
  if (address.get('overdue') === 'true') return 'overdue'
  if (address.get('amended') === 'true') return 'amended'
  if (address.get('waitingRelease') === 'true') return 'waiting'
  if (address.get('reversed') === 'true') return 'reversed'
  if (address.get('status') === 'OPEN') return 'open'
  return 'all'
}

/** Every row of the view in one read (the lists take a limit, no cursor): more than the file holds is refused by the engine. */
const ALL_ROWS = EXPORT_LIMITS.maxRows + 1

const meOf = (caller: CommandCaller): string => (caller.factoryContext?.audience === 'office' ? caller.factoryContext.actorId : '')
const fill = (template: string, params: Readonly<Record<string, string | number>>): string => template.replace(/\{(\w+)\}/g, (all, name: string) => (name in params ? String(params[name]) : all))
const plural = (words: (code: string) => string, key: string, count: number, params: Readonly<Record<string, string | number>> = {}): string => fill(words(`${key}_${count === 1 ? 'one' : 'other'}`), { count, ...params })

type Who = { readonly kind: 'FLOOR' | 'OFFICE'; readonly userId: string | null }
const whoWords = (who: Who, me: string, words: (code: string) => string): string => words(who.kind === 'FLOOR' ? 'who.bench' : who.userId === me ? 'who.you' : 'who.office')

function statusWords(row: InspectionRow, words: (code: string) => string): string {
  const status =
    row.status === 'OPEN' ? 'status.OPEN' : row.status === 'CANCELLED' ? 'status.CANCELLED' : row.status === 'FAILED' ? 'status.FAILED' : row.onHold && row.reversed > 0 ? 'status.REVERSED' : row.overridden ? 'status.PASSED_OVERRIDE' : 'status.PASSED'
  const parts = [words(status)]
  if (row.amended) parts.push(words('status.AMENDED'))
  if (row.undecided) parts.push(words('list.undecided'))
  else if (row.onHold) parts.push(row.status === 'FAILED' ? words('hold.failed') : plural(words, 'hold.reversed', row.reversed))
  if (row.holds > 0 || row.ncrs > 0) parts.push(fill(words('list.decidedIn'), { holds: row.holds, ncrs: row.ncrs }))
  return parts.join(' · ')
}

function assignedWords(row: InspectionRow, me: string, words: (code: string) => string): string | null {
  if (row.status !== 'OPEN') return null
  const assigned = row.assigned
  if (!assigned) return words('assign.nobody')
  if (assigned.kind === 'USER') return assigned.userId === me ? words('assign.you') : assigned.name ? assigned.name : words('assign.office')
  return words('assign.bench')
}

/** By when it is due (web model.ts dueState): the time, "· Overdue" past it while open; none said only while open. */
function dueCell(row: InspectionRow, words: (code: string) => string) {
  if (!row.dueAt) return row.status === 'OPEN' ? words('due.none') : null
  if (row.status === 'OPEN' && row.overdue) return `${instantText(row.dueAt)} · ${words('due.overdueTag')}`
  return { at: row.dueAt }
}

// ---- N33: the incoming and in-line rows, in the words of their own cells (web areas/quality/inspections depth/model.ts) ----
type Words = (code: string) => string
const amount = (quantity: string | number): number | string => (Number.isFinite(Number(quantity)) ? Number(quantity) : quantity)
const UOMS = new Set(['HIDE', 'PCS', 'M', 'M2', 'FT2', 'DM2', 'KG', 'PAIR'])
const PLURAL_UOMS = new Set(['HIDE', 'PCS', 'PAIR'])
function quantityWords(quantity: string, uom: string, words: Words): string {
  const count = amount(quantity)
  if (!UOMS.has(uom)) return fill(words('uom.other'), { count, uom })
  return PLURAL_UOMS.has(uom) && typeof count === 'number' ? plural(words, `uom.${uom}`, count) : fill(words(`uom.${uom}`), { count })
}
const incomingStatus = (row: IncomingRow, words: Words): string =>
  [
    words(row.status === 'DECIDED' ? (row.computedResult === 'FAIL' ? 'status.DECIDED_FAIL' : 'status.DECIDED_PASS') : `status.${row.status}`),
    ...(row.amended ? [words('status.AMENDED')] : []),
    ...(row.decision ? [fill(words('decision.split'), { accepted: amount(row.decision.accepted), rejected: amount(row.decision.rejected), toSort: amount(row.decision.toSort) })] : []),
  ].join(' · ')
const inlineStatus = (row: InlineRow, words: Words): string => [words(row.status === 'DECIDED' ? `outcome.${row.outcome ?? 'none'}` : `status.${row.status}`), ...(row.dhu ? [fill(words('inline.dhu'), { dhu: row.dhu })] : [])].join(' · ')
const inlineSubject = (row: InlineRow, words: Words): string =>
  row.bundle ? fill(words('subject.bundle'), { bundle: row.bundle.code, workOrder: row.workOrder?.number ?? '' }) : (row.workOrder?.number ?? fill(words('subject.line'), { line: row.line?.code ?? '' }))
const sampleWords = (done: number | null | undefined, sample: number, words: Words): string => (done === null || done === undefined ? fill(words('sample.only'), { sample }) : fill(words('sample.nOf'), { done, sample }))
const planWords = (plan: { code: string; number: number } | null | undefined, none: string, words: Words): string => (plan ? fill(words('plan.version'), { code: plan.code, number: plan.number }) : words(none))

const releasedBack = (row: ReleaseRow): number => row.reversals.reduce((sum, reversal) => sum + reversal.quantity, 0)
const lastReversal = (row: ReleaseRow) => [...row.reversals].sort((a, b) => b.reversedAt.localeCompare(a.reversedAt))[0] ?? null

export const inspections = defineExportSource<Query, Row>({
  listKey: 'quality.inspections',
  permission: QUALITY_INSPECTIONS_VIEW,
  query(address) {
    const view = viewOf(address)
    const kind = { incoming: 'INCOMING', inline: 'INLINE', final: 'FINAL' }[address.get('kind') ?? '']
    const f = barTermWith(address, INSPECTION_FILTERS, { customer: partyTerm(address), kind })
    if (view === 'lots') return { kind: 'lots', f }
    if (view === 'reversed') return { kind: 'releases', f }
    if (view === 'open') return { kind: 'inspections', joined: true, status: 'OPEN', f }
    if (view === 'mine') return { kind: 'inspections', assigned: 'me', f }
    if (view === 'overdue') return { kind: 'inspections', overdue: true, f }
    if (view === 'waiting') return { kind: 'inspections', waitingRelease: true, f }
    if (view === 'failed') return { kind: 'inspections', failedUndecided: true, f }
    if (view === 'amended') return { kind: 'inspections', amended: true, f }
    return { kind: 'inspections', joined: true, f }
  },
  // The row keys of the screen (its selection): a kind and an id in the one list, the id in the other two.
  idOf: (entry) => (entry.kind === 'inspections' ? `FINAL:${entry.row.id}` : entry.kind === 'incoming' ? `INCOMING:${entry.row.id}` : entry.kind === 'inline' ? `INLINE:${entry.row.id}` : entry.row.id),
  async read(caller, query) {
    const me = meOf(caller)
    const { f } = query
    if (query.kind === 'releases') {
      const page = await listReleases(caller, { reversed: true, f, limit: ALL_ROWS })
      return { rows: page.releases.map((row) => ({ kind: 'releases' as const, me, row })), next: null }
    }
    if (query.kind === 'lots') {
      const held = heldLotsBar(officeOf(caller), f)
      const page = held ? await listLots(caller, { onHold: true, ...held, limit: ALL_ROWS }) : { lots: [] }
      return { rows: page.lots.map((row) => ({ kind: 'lots' as const, row })), next: null }
    }
    const { kind: _kind, joined, f: _f, ...view } = query
    const finals = await listInspections(caller, { ...view, f, limit: ALL_ROWS })
    const rows: Exclude<Row, { kind: 'releases' | 'lots' }>[] = finals.inspections.map((row) => ({ kind: 'inspections' as const, me, row }))
    if (joined) {
      const actor = actorOf(officeOf(caller))
      const status = query.status ? { status: query.status } : {}
      if (holds(actor, QUALITY_INCOMING_VIEW)) rows.push(...(await listIncoming(caller, { ...status, f, limit: ALL_ROWS })).items.map((row) => ({ kind: 'incoming' as const, row })))
      if (holds(actor, QUALITY_INPROCESS_VIEW)) rows.push(...(await listChecks(caller, { ...status, f }, { limit: ALL_ROWS })).checks.map((row) => ({ kind: 'inline' as const, row })))
      rows.sort((a, b) => b.row.createdAt.localeCompare(a.row.createdAt) || b.row.id.localeCompare(a.row.id))
    }
    return { rows, next: null }
  },
  columns: {
    // Inspections
    inspection: { value: (entry, words) => (entry.kind === 'inspections' ? entry.row.label : entry.kind === 'incoming' ? entry.row.number : entry.kind === 'inline' ? fill(words(`inline.label.${entry.row.kind}`), { where: entry.row.workOrder?.number ?? entry.row.line?.code ?? '' }) : null) },
    kind: { value: (entry, words) => (entry.kind === 'inspections' ? words('kind.FINAL') : entry.kind === 'incoming' ? words('kind.INCOMING') : entry.kind === 'inline' ? words('kind.INLINE') : null) },
    supplier: { value: (entry) => (entry.kind === 'incoming' ? (entry.row.supplier?.name ?? null) : null) },
    sample: {
      value: (entry, words) =>
        entry.kind === 'inspections' ? sampleWords(entry.row.inspected, entry.row.sampleSize, words) : entry.kind === 'incoming' ? sampleWords(entry.row.done, entry.row.sampleSize, words) : entry.kind === 'inline' && entry.row.sampleSize !== null ? sampleWords(entry.row.inspected ?? 0, entry.row.sampleSize, words) : null,
    },
    plan: { value: (entry, words) => (entry.kind === 'inspections' ? planWords(entry.row.planVersion, 'plan.w1', words) : entry.kind === 'incoming' ? planWords(entry.row.plan, 'plan.none', words) : entry.kind === 'inline' ? words(entry.row.hasPlan ? 'plan.onPlan' : 'plan.none') : null) },
    assigned: {
      value: (entry, words) =>
        entry.kind === 'inspections' ? assignedWords(entry.row, entry.me, words) : entry.kind === 'incoming' ? words(entry.row.inspectorKind === 'FLOOR' ? 'who.bench' : entry.row.inspectorKind === 'OFFICE' ? 'who.office' : 'who.nobody') : null,
    },
    due: { value: (entry, words) => (entry.kind === 'inspections' ? dueCell(entry.row, words) : (entry.kind === 'incoming' || entry.kind === 'inline') && entry.row.dueAt ? { at: entry.row.dueAt } : null) },
    released: { value: (entry, words) => (entry.kind === 'inspections' ? fill(words('list.released'), { released: entry.row.released, lot: entry.row.lotSize }) : null) },
    inspector: { value: (entry, words) => (entry.kind === 'inspections' ? whoWords(entry.row.inspector, entry.me, words) : entry.kind === 'incoming' && entry.row.status === 'DECIDED' ? words(entry.row.inspectorKind === 'FLOOR' ? 'who.bench' : 'who.office') : null) },
    decided: { value: (entry) => ((entry.kind === 'inspections' || entry.kind === 'incoming' || entry.kind === 'inline') && entry.row.decidedAt ? { at: entry.row.decidedAt } : null) },
    // The subject: the work order (an inspection, a release, an in-line check with its bundle or line), the lot and its material.
    workOrder: {
      value: (entry, words) =>
        entry.kind === 'inspections' || entry.kind === 'releases' ? entry.row.number : entry.kind === 'inline' ? inlineSubject(entry.row, words) : entry.kind === 'incoming' ? (entry.row.lot ? fill(words('subject.lot'), { lot: entry.row.lot.code, item: entry.row.item?.name ?? '' }) : words('subject.workshop')) : null,
    },
    // Inspections: the inspection's status; lots: the lot's quality status.
    status: { value: (entry, words) => (entry.kind === 'inspections' ? statusWords(entry.row, words) : entry.kind === 'incoming' ? incomingStatus(entry.row, words) : entry.kind === 'inline' ? inlineStatus(entry.row, words) : entry.kind === 'lots' ? words(`lotStatus.${entry.row.qualityStatus}`) : null) },
    // Inspections: the lot's size; lots: the lot's code.
    lot: {
      value: (entry, words) =>
        entry.kind === 'inspections' ? plural(words, 'lot.garments', entry.row.lotSize) : entry.kind === 'incoming' ? quantityWords(entry.row.lotSize, entry.row.uom, words) : entry.kind === 'inline' ? (entry.row.pieces > 0 ? plural(words, 'lot.pieces', entry.row.pieces) : null) : entry.kind === 'lots' ? entry.row.code : null,
    },
    // Releases (the reversed view)
    release: { value: (entry, words) => (entry.kind === 'releases' ? (entry.row.releaseNumber ? fill(words('release.number'), { number: entry.row.releaseNumber }) : fill(words('release.unnumbered'), { workOrder: entry.row.number })) : null) },
    back: {
      value: (entry, words) => {
        if (entry.kind !== 'releases') return null
        const last = lastReversal(entry.row)
        const back = fill(words('list.backOf'), { back: releasedBack(entry.row), released: entry.row.quantity })
        return last ? `${back} · ${words(last.reasonCode ? `reason.${last.reasonCode}` : 'reason.none')}` : back
      },
    },
    by: { value: (entry, words) => (entry.kind === 'releases' ? whoWords(entry.row.releasedBy, entry.me, words) : null) },
    second: { value: (entry, words) => (entry.kind === 'releases' ? (entry.row.secondPerson.reasons.length === 0 ? words('list.alone') : entry.row.secondPerson.reasons.map((reason) => words(`secondPersonShort.${reason}`)).join(' · ')) : null) },
    // Releases: garments still on hold; lots: why the lot is held.
    hold: { value: (entry, words) => (entry.kind === 'releases' ? (entry.row.onHold > 0 ? plural(words, 'list.holdCount', entry.row.onHold) : words('list.holdCleared')) : entry.kind === 'lots' ? (entry.row.hold ?? entry.row.qualityNote ?? null) : null) },
    // Lots on hold
    item: { value: (entry) => (entry.kind === 'lots' ? `${entry.row.item.name} · ${entry.row.item.code}` : null) },
    crvi: { value: (entry, words) => (entry.kind === 'lots' ? words(`crVi.${entry.row.crVi.status}`) : null) },
  },
  words: {
    it: {
      'kind.FINAL': 'Finale',
      'kind.INCOMING': 'In arrivo',
      'kind.INLINE': 'In linea',
      'inline.label.FIRST_PIECE': 'Primo capo · {where}',
      'inline.label.CUTTING': 'Controllo taglio · {where}',
      'inline.label.ROVING': 'Controllo itinerante · {where}',
      'inline.label.END_OF_LINE': 'Fine linea · {where}',
      'inline.dhu': 'DHU {dhu}',
      'subject.lot': 'Lotto {lot} · {item}',
      'subject.workshop': 'Merce di ritorno da un laboratorio',
      'subject.bundle': 'Fascio {bundle} · {workOrder}',
      'subject.line': 'Linea {line}',
      'lot.garments_one': '{count} capo',
      'lot.garments_other': '{count} capi',
      'lot.pieces_one': '{count} pezzo controllato',
      'lot.pieces_other': '{count} pezzi controllati',
      'sample.nOf': '{done} su {sample}',
      'sample.only': 'Campione {sample}',
      'plan.version': '{code} v{number}',
      'plan.w1': 'Checklist semplice',
      'plan.onPlan': 'Su un piano',
      'plan.none': 'Nessun piano',
      'uom.HIDE_one': '{count} pelle',
      'uom.HIDE_other': '{count} pelli',
      'uom.PCS_one': '{count} pezzo',
      'uom.PCS_other': '{count} pezzi',
      'uom.PAIR_one': '{count} paio',
      'uom.PAIR_other': '{count} paia',
      'uom.M': '{count} m',
      'uom.M2': '{count} m²',
      'uom.DM2': '{count} dm²',
      'uom.FT2': '{count} ft²',
      'uom.KG': '{count} kg',
      'uom.other': '{count} {uom}',
      'status.DECIDED_PASS': 'Decisa · conforme',
      'status.DECIDED_FAIL': 'Decisa · non conforme',
      'status.AMENDED': 'Rettificata',
      'outcome.APPROVED': 'Approvato',
      'outcome.REJECTED': 'Respinto',
      'outcome.PASS': 'Conforme',
      'outcome.FAIL': 'Non conforme',
      'outcome.GREEN': 'Verde',
      'outcome.AMBER': 'Giallo',
      'outcome.RED': 'Rosso',
      'outcome.none': 'Deciso',
      'who.nobody': 'Ancora nessuno',
      'decision.split': 'Accettati {accepted} · respinti {rejected} · da selezionare {toSort}',
      'status.OPEN': 'Aperta',
      'status.PASSED': 'Superata',
      'status.PASSED_OVERRIDE': 'Superata (con deroga)',
      'status.FAILED': 'Non superata',
      'status.CANCELLED': 'Annullata',
      'status.REVERSED': 'Superata · rilascio revocato',
      'list.undecided': 'Non ancora decisa: metti un blocco o apri una non conformità',
      'hold.failed': 'Bloccati: rilavora e ispeziona di nuovo',
      'hold.reversed_one': 'Bloccato: {count} revocato',
      'hold.reversed_other': 'Bloccati: {count} revocati',
      'list.decidedIn': 'Blocchi {holds} · Non conformità {ncrs}',
      'assign.nobody': 'Non assegnata',
      'due.none': 'Nessuna scadenza',
      'due.overdueTag': 'In ritardo',
      'assign.you': 'Tu',
      'assign.office': "Un ispettore d'ufficio",
      'assign.bench': 'Un ispettore al banco',
      'list.released': '{released} di {lot} rilasciati',
      'who.you': 'Tu',
      'who.bench': 'Al banco',
      'who.office': 'In ufficio',
      'release.number': 'Rilascio {number}',
      'release.unnumbered': '{workOrder} · rilascio',
      'list.backOf': '{back} di {released} revocati',
      'reason.WRONG_RESULT': 'Esito registrato per errore',
      'reason.DEFECT_FOUND_LATER': 'Difetto trovato dopo',
      'reason.CERTIFICATE_PROBLEM': 'Problema di certificato',
      'reason.CUSTOMER_COMPLAINT': 'Reclamo del cliente',
      'reason.RECALL': 'Richiamo',
      'reason.none': 'Nessun tipo di motivo (record precedente)',
      'list.holdCount_one': '{count} bloccato',
      'list.holdCount_other': '{count} bloccati',
      'list.holdCleared': 'Blocco tolto: una nuova ispezione è superata',
      'list.alone': 'Rilasciato da solo',
      'secondPersonShort.OVERRIDE': 'Seconda persona: deroga',
      'secondPersonShort.CUSTOMER': 'Seconda persona: cliente in elenco',
      'secondPersonShort.ALWAYS': 'Seconda persona: sempre',
      'lotStatus.QUARANTINE': 'In quarantena',
      'lotStatus.RELEASED': 'Rilasciato',
      'lotStatus.REJECTED': 'Respinto',
      'lotStatus.BLOCKED': 'Bloccato',
      'crVi.NOT_REQUIRED': 'Cr VI non richiesto',
      'crVi.PENDING': 'Cr VI in attesa',
      'crVi.PASS': 'Cr VI conforme',
      'crVi.FAIL': 'Cr VI non conforme',
    },
    en: {
      'kind.FINAL': 'Final',
      'kind.INCOMING': 'Incoming',
      'kind.INLINE': 'In-line',
      'inline.label.FIRST_PIECE': 'First piece · {where}',
      'inline.label.CUTTING': 'Cutting check · {where}',
      'inline.label.ROVING': 'Roving check · {where}',
      'inline.label.END_OF_LINE': 'End of line · {where}',
      'inline.dhu': 'DHU {dhu}',
      'subject.lot': 'Lot {lot} · {item}',
      'subject.workshop': 'Goods back from a workshop',
      'subject.bundle': 'Bundle {bundle} · {workOrder}',
      'subject.line': 'Line {line}',
      'lot.garments_one': '{count} garment',
      'lot.garments_other': '{count} garments',
      'lot.pieces_one': '{count} piece looked at',
      'lot.pieces_other': '{count} pieces looked at',
      'sample.nOf': '{done} of {sample}',
      'sample.only': 'Sample {sample}',
      'plan.version': '{code} v{number}',
      'plan.w1': 'Plain checklist',
      'plan.onPlan': 'On a plan',
      'plan.none': 'No plan',
      'uom.HIDE_one': '{count} hide',
      'uom.HIDE_other': '{count} hides',
      'uom.PCS_one': '{count} piece',
      'uom.PCS_other': '{count} pieces',
      'uom.PAIR_one': '{count} pair',
      'uom.PAIR_other': '{count} pairs',
      'uom.M': '{count} m',
      'uom.M2': '{count} m²',
      'uom.DM2': '{count} dm²',
      'uom.FT2': '{count} ft²',
      'uom.KG': '{count} kg',
      'uom.other': '{count} {uom}',
      'status.DECIDED_PASS': 'Decided · passed',
      'status.DECIDED_FAIL': 'Decided · failed',
      'status.AMENDED': 'Amended',
      'outcome.APPROVED': 'Approved',
      'outcome.REJECTED': 'Rejected',
      'outcome.PASS': 'Passed',
      'outcome.FAIL': 'Failed',
      'outcome.GREEN': 'Green',
      'outcome.AMBER': 'Amber',
      'outcome.RED': 'Red',
      'outcome.none': 'Decided',
      'who.nobody': 'Nobody yet',
      'decision.split': 'Accepted {accepted} · rejected {rejected} · to sort {toSort}',
      'status.OPEN': 'Open',
      'status.PASSED': 'Passed',
      'status.PASSED_OVERRIDE': 'Passed (override)',
      'status.FAILED': 'Failed',
      'status.CANCELLED': 'Cancelled',
      'status.REVERSED': 'Passed · release taken back',
      'list.undecided': 'Not decided yet: place a hold or create an NCR',
      'hold.failed': 'On hold: rework, inspect again',
      'hold.reversed_one': 'On hold: {count} taken back',
      'hold.reversed_other': 'On hold: {count} taken back',
      'list.decidedIn': 'Holds {holds} · NCRs {ncrs}',
      'assign.nobody': 'Not assigned',
      'due.none': 'No due time',
      'due.overdueTag': 'Overdue',
      'assign.you': 'You',
      'assign.office': 'An office inspector',
      'assign.bench': 'A bench inspector',
      'list.released': '{released} of {lot} released',
      'who.you': 'You',
      'who.bench': 'At the bench',
      'who.office': 'In the office',
      'release.number': 'Release {number}',
      'release.unnumbered': '{workOrder} · release',
      'list.backOf': '{back} of {released} taken back',
      'reason.WRONG_RESULT': 'Wrong result recorded',
      'reason.DEFECT_FOUND_LATER': 'Defect found later',
      'reason.CERTIFICATE_PROBLEM': 'Certificate problem',
      'reason.CUSTOMER_COMPLAINT': 'Customer complaint',
      'reason.RECALL': 'Recall',
      'reason.none': 'No reason kind (older record)',
      'list.holdCount_one': '{count} on hold',
      'list.holdCount_other': '{count} on hold',
      'list.holdCleared': 'Hold cleared: a new inspection passed',
      'list.alone': 'Released alone',
      'secondPersonShort.OVERRIDE': 'Second person: override',
      'secondPersonShort.CUSTOMER': 'Second person: listed customer',
      'secondPersonShort.ALWAYS': 'Second person: always',
      'lotStatus.QUARANTINE': 'In quarantine',
      'lotStatus.RELEASED': 'Released',
      'lotStatus.REJECTED': 'Rejected',
      'lotStatus.BLOCKED': 'Blocked',
      'crVi.NOT_REQUIRED': 'Cr VI not required',
      'crVi.PENDING': 'Cr VI waiting',
      'crVi.PASS': 'Cr VI pass',
      'crVi.FAIL': 'Cr VI fail',
    },
  },
})
