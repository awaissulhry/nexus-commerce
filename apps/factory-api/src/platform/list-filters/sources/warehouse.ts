import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_COUNTS_VIEW } from '@nexus/factory-domain/inventory/counts/permissions'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { COUNT_FILTERS, HIDE_FILTERS, LOT_FILTERS, MOVE_FILTERS, STOCK_FILTERS } from '@nexus/factory-domain/views/filters/lists/warehouse'
import type { Prisma } from '@nexus/factory-db'
import { COUNT_SCOPE } from '../../../modules/inventory/counts/views'
import { wholeWarehouseDoor } from '../../../modules/inventory/ledger/access'
import { SCOPE as STOCK_SCOPE } from '../../../modules/inventory/stock/read-kit'
import { choicesOf, filterSource, lotChoices, materialChoices, materialColourChoices, partyChoices, placeChoices, siteChoices, type ChoicesRead, type FilterSource } from '../source'

/** N33 — the choices of the Warehouse's filter bars, each through the list's own wall (company and site). */

const counts = (actor: Actor) => scopeWhere(actor, INVENTORY_COUNTS_VIEW, COUNT_SCOPE) as Prisma.StockCountWhereInput
/** The stock this reader sees, by its moves and by its lots (the wall of Stock, Lots, Hides and Moves: the reader's companies and sites). */
const moves = (actor: Actor) => scopeWhere(actor, INVENTORY_STOCK_VIEW, STOCK_SCOPE) as Prisma.StockMoveWhereInput
const lots = (actor: Actor) => scopeWhere(actor, INVENTORY_STOCK_VIEW, STOCK_SCOPE) as Prisma.LotWhereInput
const hides = (actor: Actor): Prisma.HideWhereInput => ({ lot: lots(actor) })
const hideLots = (actor: Actor): Prisma.LotWhereInput => ({ AND: [lots(actor), { hides: { some: {} } }] })

const typed = (search: string) => ({ contains: search, mode: 'insensitive' as const })
/** The grades and the shades written on the hides of the list: the words are the values (a hide without a shade says its lot's). */
const gradeChoices: ChoicesRead = ({ db, actor }, ask) =>
  choicesOf(
    ask,
    async ({ search, ids }, take) =>
      (await db.hide.findMany({ where: { AND: [hides(actor), { grade: { not: null } }, ids ? { grade: { in: [...ids] } } : {}, search ? { grade: typed(search) } : {}] }, distinct: ['grade'], orderBy: { grade: 'asc' }, take, select: { grade: true } })).map((row) => ({ id: row.grade! })),
    (row) => row.id,
  )
const shadeChoices: ChoicesRead = ({ db, actor }, ask) =>
  choicesOf(
    ask,
    async ({ search, ids }, take) => {
      const asked = { AND: [{ shade: { not: null } }, ids ? { shade: { in: [...ids] } } : {}, search ? { shade: typed(search) } : {}] }
      const [own, ofLots] = await Promise.all([
        db.hide.findMany({ where: { AND: [hides(actor), asked] }, distinct: ['shade'], orderBy: { shade: 'asc' }, take, select: { shade: true } }),
        db.lot.findMany({ where: { AND: [lots(actor), { hides: { some: { shade: null } } }, asked] }, distinct: ['shade'], orderBy: { shade: 'asc' }, take, select: { shade: true } }),
      ])
      return [...new Set([...own, ...ofLots].map((row) => row.shade!))].sort((a, b) => a.localeCompare(b)).slice(0, take).map((id) => ({ id }))
    },
    (row) => row.id,
  )

export const WAREHOUSE_FILTERS: readonly FilterSource[] = [
  filterSource(COUNT_FILTERS, wholeWarehouseDoor(INVENTORY_COUNTS_VIEW), INVENTORY_COUNTS_VIEW, {
    site: siteChoices((actor) => ({ stockCounts: { some: counts(actor) } })),
    place: placeChoices((actor) => ({ stockCounts: { some: counts(actor) } })),
    material: materialChoices((actor) => ({ stockCounts: { some: counts(actor) } })),
  }),
  filterSource(STOCK_FILTERS, wholeWarehouseDoor(INVENTORY_STOCK_VIEW), INVENTORY_STOCK_VIEW, {
    material: materialChoices((actor) => ({ stockMoves: { some: moves(actor) } })),
    colour: materialColourChoices((actor) => ({ stockMoves: { some: moves(actor) } })),
    supplier: partyChoices((actor) => ({ lots: { some: { AND: [lots(actor), { moves: { some: {} } }] } } }), 'shown'),
    site: siteChoices((actor) => ({ stockMoves: { some: moves(actor) } })),
    place: placeChoices((actor) => ({ OR: [{ movesIn: { some: moves(actor) } }, { movesOut: { some: moves(actor) } }] })),
  }),
  filterSource(LOT_FILTERS, wholeWarehouseDoor(INVENTORY_STOCK_VIEW), INVENTORY_STOCK_VIEW, {
    supplier: partyChoices((actor) => ({ lots: { some: lots(actor) } }), 'shown'),
    material: materialChoices((actor) => ({ lots: { some: lots(actor) } })),
    colour: materialColourChoices((actor) => ({ lots: { some: lots(actor) } })),
    site: siteChoices((actor) => ({ lots: { some: lots(actor) } })),
  }),
  filterSource(HIDE_FILTERS, wholeWarehouseDoor(INVENTORY_STOCK_VIEW), INVENTORY_STOCK_VIEW, {
    material: materialChoices((actor) => ({ lots: { some: hideLots(actor) } })),
    colour: materialColourChoices((actor) => ({ lots: { some: hideLots(actor) } })),
    lot: lotChoices(hideLots),
    grade: gradeChoices,
    shade: shadeChoices,
    place: placeChoices((actor) => ({ movesIn: { some: { AND: [moves(actor), { hideId: { not: null } }] } } })),
    site: siteChoices((actor) => ({ lots: { some: hideLots(actor) } })),
  }),
  filterSource(MOVE_FILTERS, wholeWarehouseDoor(INVENTORY_STOCK_VIEW), INVENTORY_STOCK_VIEW, {
    material: materialChoices((actor) => ({ stockMoves: { some: moves(actor) } })),
    lot: lotChoices((actor) => ({ AND: [lots(actor), { moves: { some: {} } }] })),
    place: placeChoices((actor) => ({ OR: [{ movesIn: { some: moves(actor) } }, { movesOut: { some: moves(actor) } }] })),
    site: siteChoices((actor) => ({ stockMoves: { some: moves(actor) } })),
  }),
]
