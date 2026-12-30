import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { LEDGER_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import { PEOPLE_EARNINGS_RECORDS } from '@nexus/factory-domain/people/earnings/permissions'
import { EARNINGS_KINDS } from '@nexus/factory-domain/people/earnings/rules'
import { ledger } from '../../../modules/people/earnings/entries'
import type { LedgerQuery } from '../../../modules/people/earnings/contract'
import { barTermWith, defineExportSource } from '../source'

/**
 * People › Piece rates › Earnings ledger (SCR-158; B-W2b-62, design header "Export earnings"): the list as the screen shows
 * it, through its own read (people.earnings.records over its sites): date, bundle, operation, pieces, minutes, rate, amount
 * (`pay` grain: a column of a grain the person does not hold is never read into the file), source, what it reverses or
 * corrects, why. Never a worker's name or key: the file carries what the list shows (Owner answer W1). The address is the
 * list's own (web areas/people/piecerates model.ts): the top bar's `?site=` and the ledger's filter bar `?f2=` (N33), with the older
 * `?ledgerPeriod=`, `?ledgerLine=`, `?ledgerKind=` read into it.
 */

type Row = Awaited<ReturnType<typeof ledger>>['entries'][number]
type Query = Omit<LedgerQuery, 'cursor' | 'limit' | 'employeeId' | 'groupBy'>

const idOf = (address: URLSearchParams, term: string): string | undefined => {
  const value = address.get(term) || undefined
  if (value && !isUuid(value)) throw new ValidationError('Not a known filter.', [{ path: `query/${term}`, ...inWords('An id.', 'Scegli dall’elenco.') }], 'Questo filtro non c’è.')
  return value
}

export const earningsLedger = defineExportSource<Query, Row>({
  listKey: 'people.piecerates.ledger',
  permission: PEOPLE_EARNINGS_RECORDS,
  page: '/people/piecerates',
  query(address) {
    const kind = address.get('ledgerKind') ?? ''
    const older = { period: idOf(address, 'ledgerPeriod'), line: idOf(address, 'ledgerLine'), kind: (EARNINGS_KINDS as readonly string[]).includes(kind) ? kind : undefined }
    return { siteId: idOf(address, 'site'), f: barTermWith(address, LEDGER_FILTERS, older, 'f2') }
  },
  async read(caller, query, cursor, limit) {
    const page = await ledger(caller, { ...query, limit: Math.min(limit, 200), ...(cursor ? { cursor } : {}) })
    return { rows: page.entries, next: page.nextCursor }
  },
  columns: {
    date: { value: (row) => ({ day: row.workDate }) },
    bundle: { value: (row) => row.bundle ?? '' },
    operation: { value: (row) => (row.operation ? `${row.operation.code} ${row.operation.name}` : '') },
    pieces: { value: (row) => row.pieces },
    minutes: { value: (row) => (row.minutes === null ? null : { decimal: row.minutes }) },
    rate: { grain: 'pay', value: (row) => (row.rate === null ? null : { decimal: row.rate }) },
    amount: { grain: 'pay', value: (row) => ({ minor: row.amount, currency: row.currency }) },
    source: { value: (row, words) => words(row.reversesId ? 'REVERSAL' : row.kind) },
    corrects: { value: (row) => row.correctsMonth ?? '' },
    reason: { value: (row) => row.reason ?? '' },
  },
  words: {
    it: { SCAN: 'Scansione', TEAM_SPLIT: 'Quota di squadra', MAKE_UP: 'Integrazione', OFF_STANDARD: 'Tempo fuori cottimo', ADJUSTMENT: 'Correzione', BONUS: 'Premio', REVERSAL: 'Storno' },
    en: { SCAN: 'Scan', TEAM_SPLIT: 'Team share', MAKE_UP: 'Make-up', OFF_STANDARD: 'Off-standard time', ADJUSTMENT: 'Correction', BONUS: 'Bonus', REVERSAL: 'Reversal' },
  },
})
