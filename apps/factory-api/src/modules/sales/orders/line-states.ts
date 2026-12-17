import type { FactoryClient } from '@nexus/factory-db'
import { lineFieldsOf } from '@nexus/factory-domain/sales/change-requests/line-fields'
import { LINE_STATE_WORDS, lineStateOf, type LineState } from '@nexus/factory-domain/sales/change-requests/line-state'
import { CHANGE_OR_CANCEL, isWaitingRequest, type AskedCell, type OrderRequestKind, type RequestStatus } from '@nexus/factory-domain/sales/change-requests/rules'
import type { LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { CommandTx } from '../../../core/command'
import { readCells } from '../change-requests/store'

/**
 * s2-lines-tabs (session 2 PR 3, plan item 11): the Status column of a confirmed order's lines, for both doors — each line's state
 * (factory-domain sales/change-requests/line-state), and while the customer's change or cancel of it waits, the values asked, to stand
 * beside the official ones. Read in the reader's own scope (the portal: its party's requests only, by row-level security); the names of
 * asked colours by the caller. Never a price: a counter-offer's fee stays in the requests' own read, behind the price right.
 */

type Reader = FactoryClient | CommandTx

export interface LineStateRow {
  readonly state: LineState
  readonly request: { readonly id: string; readonly kind: OrderRequestKind; readonly status: RequestStatus; readonly version: number } | null
  readonly reason: string | null
  readonly cells: readonly AskedCell[] | null
}

/** Every line's state; `cells`: what the waiting ask asks of it (null: nothing waits). */
export async function readLineStates(db: Reader, orderId: string, lines: readonly { readonly id: string; readonly quantity: number; readonly closedShortQuantity: number | null }[]): Promise<Map<string, LineStateRow>> {
  const rows = lines.length === 0 ? [] : await db.orderChangeRequest.findMany({ where: { orderId, kind: { in: [...CHANGE_OR_CANCEL] }, status: { not: 'WITHDRAWN' } }, select: { id: true, kind: true, status: true, answer: true, version: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const cells = await readCells(db, rows.map((row) => row.id))
  const asks = rows.map((row) => ({ id: row.id, kind: row.kind as OrderRequestKind, status: row.status as RequestStatus, lineIds: [...new Set((cells.get(row.id) ?? []).map((cell) => cell.orderLineId))] }))
  const byId = new Map(rows.map((row) => [row.id, row]))
  return new Map(
    lines.map((line) => {
      const { state, askId } = lineStateOf(line, asks)
      const row = askId === null ? undefined : byId.get(askId)
      return [
        line.id,
        {
          state,
          request: row ? { id: row.id, kind: row.kind as OrderRequestKind, status: row.status as RequestStatus, version: row.version } : null,
          reason: row && row.status === 'REFUSED' ? row.answer : null,
          cells: row && isWaitingRequest(row.status) ? (cells.get(row.id) ?? []).filter((cell) => cell.orderLineId === line.id) : null,
        },
      ]
    }),
  )
}

/** The colours the waiting asks name (their names are read by the caller, in the scope that may). */
export const askedColourwaysOf = (states: ReadonlyMap<string, LineStateRow>): string[] => [...new Set([...states.values()].flatMap((row) => (row.cells ?? []).flatMap((cell) => (cell.colourwayId ? [cell.colourwayId] : []))))]

/** One line's state as a door reads it. */
export function lineStateView(row: LineStateRow | undefined, door: 'customer' | 'office', colourways: ReadonlyMap<string, { readonly code: string; readonly name: string }>): LineStateView {
  const state = row?.state ?? 'CONFIRMED'
  const cells = row?.cells ?? null
  const fields = cells?.map(lineFieldsOf).find((ask) => ask !== null) ?? null
  const sized = cells?.filter((cell) => lineFieldsOf(cell) === null) ?? []
  const colourwayId = sized.find((cell) => cell.colourwayId)?.colourwayId ?? null
  const colourway = colourwayId ? colourways.get(colourwayId) : undefined
  return {
    code: state,
    words: LINE_STATE_WORDS[door][state],
    request: row?.request ?? null,
    reason: row?.reason ?? null,
    asked:
      cells === null || !row?.request
        ? null
        : {
            cancel: row.request.kind === 'CANCEL',
            sizes: sized.flatMap((cell) => (cell.size === null ? [] : [{ size: cell.size, now: cell.quantityBefore, asked: cell.quantity }])),
            colourway: colourwayId ? { id: colourwayId, code: colourway?.code ?? '', name: colourway?.name ?? '' } : null,
            note: fields?.note === undefined ? null : { asked: fields.note ?? '' },
            materialText: fields?.materialText ?? null,
            shipTo: fields?.shipTo === undefined ? null : fields.shipTo === 'AS_ORDER' ? { asked: null, addressId: null } : { asked: fields.shipTo.copy, addressId: fields.shipTo.addressId },
          },
  }
}

/** One line's state as both contracts carry it (portal-ordering/grid-schemas lineStateOut). */
export interface LineStateView {
  code: LineState
  words: { it: string; en: string }
  request: { id: string; kind: string; status: string; version: number } | null
  reason: string | null
  asked: {
    cancel: boolean
    sizes: { size: string; now: number; asked: number }[]
    colourway: { id: string; code: string; name: string } | null
    note: { asked: string } | null
    materialText: string | null
    shipTo: { asked: LineShipTo | null; addressId: string | null } | null
  } | null
}
