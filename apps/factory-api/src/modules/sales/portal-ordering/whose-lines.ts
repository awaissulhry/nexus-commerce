import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { readAcceptedLineMap, readMadeFor, readPeople } from './store'

type Reader = FactoryClient | CommandTx

export interface LineWithPeople {
  /** The row it was made from was made to measure for its customer. */
  readonly tailored: boolean
  /** As the customer typed them on the row; empty: nobody can say who. */
  readonly names: readonly string[]
}

/**
 * For whom each of these order lines is, by name, of those made from a row that was counted by person: the people the Confirm kept for the line, by their
 * id. An order without that: one person's row is theirs, and a row that stayed one line is of all of them. Of several people only while the line has as
 * many pieces as people (not once it was divided on Lines); else nobody can say. Never by their place in the row: a wrong name sends a suit to another
 * person. A NAME OF A PERSON: the caller asks first who may read it (the customer itself; in the office a reader of measurements); never for the floor.
 */
export async function whoseLinesOf(db: Reader, partyId: string, lines: readonly { readonly id: string; readonly orderId: string; readonly quantity: number }[]): Promise<Map<string, LineWithPeople>> {
  const out = new Map<string, LineWithPeople>()
  if (lines.length === 0) return out
  const rows = await db.portalOrderRequestLine.findMany({ where: { partyId, byPerson: true, removedAt: null, request: { salesOrderId: { in: [...new Set(lines.map((line) => line.orderId))] } } }, select: { id: true, requestId: true, kind: true } })
  if (rows.length === 0) return out
  const lineOf = new Map(lines.map((line) => [line.id, line]))
  const requestIds = [...new Set(rows.map((row) => row.requestId))]
  const people = await readPeople(db, requestIds)
  for (const requestId of requestIds) {
    const made = await readAcceptedLineMap(db, requestId)
    const whose = await readMadeFor(db, requestId)
    for (const row of rows.filter((entry) => entry.requestId === requestId)) {
      const into = made?.find((entry) => entry.requestLineId === row.id)?.into ?? []
      const own = people.filter((person) => person.lineId === row.id)
      for (const lineId of into) {
        const line = lineOf.get(lineId)
        if (!line) continue
        const of = whose.has(lineId) ? own.filter((person) => whose.get(lineId)!.includes(person.id)) : own.length === 1 || into.length === 1 ? own : []
        out.set(lineId, { tailored: row.kind === 'MADE_TO_MEASURE', names: of.length === 1 || line.quantity === of.length ? of.map((person) => person.name.trim()).filter((name) => name !== '') : [] })
      }
    }
  }
  return out
}
