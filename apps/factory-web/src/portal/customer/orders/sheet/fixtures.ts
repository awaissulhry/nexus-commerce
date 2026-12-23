import { defineDesignScreen } from '../../../../lib/design/design-screen'
import type { OrderRow } from '../api'
import { waitChipsOf } from './model'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { OrdersSheetOrder } from '../../../../lib/orders-sheet/model'
import { orderActsOf, type ActPerson, type WaitingButton } from '../acts/model'
import { SheetLab, type SheetLabModel } from './view/SheetLab'

/**
 * SCR-owb-portal-sheet — the customer's orders sheet's own parts (owb-po7.4): empty, the List with its buttons, sent (Take it back), late, many columns.
 * Made-up data only (Brand Alpha's race suits; example names).
 */

const COLUMNS: SheetLabModel['columns'] = [
  { id: 'c-sizing', name: 'Sizing', kind: 'CHOICE', choices: ['Standard size', 'Made to measure'], closed: false, version: 1 },
  { id: 'c-remake', name: 'Remake', kind: 'YES_NO', choices: [], closed: false, version: 1 },
  { id: 'c-comment', name: 'Comment', kind: 'TEXT', choices: [], closed: false, version: 1 },
  { id: 'c-team', name: 'Team', kind: 'TEXT', choices: [], closed: false, version: 1 },
  { id: 'c-needed', name: 'Needed by', kind: 'DATE', choices: [], closed: false, version: 1 },
]

const waits = (list: NonNullable<OrderRow['waits']>) => waitChipsOf(list)

const empty: SheetLabModel = { sent: null, withdrawn: { count: 0, shown: false }, columns: [], rows: [] }

const one: SheetLabModel = {
  ...empty,
  rows: [{ id: 'r-1', title: 'Gloves for the juniors', life: 'SENT', waits: [], lines: [], picture: true }],
}

// ── the page's List: one row for each thing that can wait ─────────────────────────────────────────────────────────────────────────────
const PERSON: ActPerson = { mayMark: true, mayAsk: true, mayWrite: true, mayOrder: true, mayDraft: true, mayChat: true, urgencyOn: false, readsWork: false, asks: null, held: null }
const STEPS = (now: number): OrdersSheetOrder['departments'] => [1, 2, 3, 4, 5, 6].map((no) => ({ no, state: no < now ? ('done' as const) : no === now ? ('now' as const) : ('later' as const) }))
type ListRow = NonNullable<SheetLabModel['list']>[number]
function listRow(n: number, subject: string, life: OrderLife, promised: string | null, pieces: number, waits: WaitingButton | null, over: { readonly now?: number; readonly late?: boolean; readonly refused?: boolean } = {}): ListRow {
  const kind = life === 'DRAFT' ? ('DRAFT' as const) : life === 'SENT' || over.refused ? ('REQUEST' as const) : ('ORDER' as const)
  return {
    order: {
      key: `row-${n}`,
      record: { kind: kind === 'ORDER' ? 'ORDER' : 'REQUEST', id: `row-${n}`, version: 1 },
      number: life === 'DRAFT' ? null : `Your order ${n}`,
      subject,
      customer: null,
      life,
      wantedFor: null,
      promised,
      daysLate: null,
      where: null,
      picture: null,
      departments: over.now ? STEPS(over.now) : [],
      chips: [],
      pieces,
      may: { open: true, send: false, deleteDraft: false, withdraw: false, askCancel: false, editLines: null },
      lines: [],
    },
    waits,
    acts: orderActsOf({ id: `row-${n}`, kind, life, refused: over.refused ?? false, row: null, takeBack: life === 'SENT' }, PERSON),
    late: over.late ?? false,
    refused: over.refused ?? false,
  }
}
const LIST: readonly ListRow[] = [
  listRow(14, 'Race suits 2027', 'IN_PRODUCTION', '2027-01-08', 3, { kind: 'YES', count: 3 }, { now: 4 }),
  listRow(13, 'Team suit for the juniors', 'IN_PRODUCTION', '2026-12-18', 1, null, { now: 3, late: true }),
  listRow(16, 'Club jackets', 'READY_TO_SHIP', '2026-12-22', 10, { kind: 'PACKAGE', pieces: 10 }),
  listRow(15, 'Team hoodies', 'CONFIRMED', '2026-12-28', 40, { kind: 'FOR_YOU', count: 2 }),
  listRow(0, 'Gloves for the spring', 'DRAFT', null, 20, { kind: 'SEND' }),
  listRow(6, 'Gloves in small sizes', 'WITHDRAWN', null, 12, { kind: 'AGAIN' }, { refused: true }),
]

export const designScreen = defineDesignScreen<SheetLabModel>({
  screen: 'SCR-owb-portal-sheet',
  title: 'The customer’s orders sheet — Take it back, Withdrawn, picture, Waits · news, Details (owb-po7)',
  view: SheetLab,
  cases: [
    { id: 'empty', label: 'Nothing yet', model: empty, note: 'No chip.' },
    { id: 'list', label: 'The List: each row with the one button that waits and its menu; an order the factory refused', model: { ...empty, list: LIST } },
    { id: 'sent', label: 'After Send: the green line with Take it back', model: { ...one, sent: { titles: ['Race suits 2027'], takeBack: true, busy: false, refused: null } } },
    {
      id: 'late',
      label: 'Late, a design waiting for your yes, a new message',
      model: { ...empty, withdrawn: { count: 2, shown: false }, rows: [{ id: 'o-12', title: 'Your order 12 · Team kit', life: 'IN_PRODUCTION', waits: waits([{ kind: 'NEW_MESSAGES', count: 1 }, { kind: 'DESIGN_APPROVAL', count: null }, { kind: 'LATE', count: null }]), lines: [], picture: true }] },
    },
    {
      id: 'columns',
      label: 'Many own columns: two chips, then "+ n"',
      model: {
        ...empty,
        columns: COLUMNS,
        rows: [{ id: 'o-13', title: 'Your order 13 · Rain jackets', life: 'CONFIRMED', waits: waits([{ kind: 'OPEN_DETAILS', count: 2 }]), lines: [{ 'c-sizing': 'Made to measure', 'c-remake': true, 'c-comment': 'Collar 1 cm lower', 'c-team': 'Alpha juniors', 'c-needed': '2027-03-01' }], picture: false }],
      },
    },
  ],
})
