import { seedUuid, type SeedContext } from '../seeding'

/**
 * "Make one first" (…_one_first_guards): rows of FirstPiece that no CLI seed writes, for the tests. The generated isolation test
 * (isolation.pg.vitest.test.ts) writes them in each tenant, on SEED-SO-0001 and SEED-SO-0002:
 *
 *   open    one piece of the first order, MAKING, with its own draft work order of exactly that piece (the first row: the plain one)
 *   back    one of the second order, taken back: its order may have a new one
 *
 * Idempotent: each is written once. Needs the sales and the production seed (seed/sales.ts, seed/production.ts) of the same namespace.
 */
export async function seedFirstPiece({ db, namespace }: SeedContext): Promise<void> {
  const tenantId = seedUuid(namespace, 'tenant')
  const actorId = seedUuid(namespace, 'actor')
  const id = (key: string): string => seedUuid(namespace, `first-piece:${key}`)
  await db.withScope({ audience: 'office', tenantId, actorId }, (client) =>
    client.$transaction(async (tx) => {
      const lines = await tx.salesOrderLine.findMany({
        where: { kind: 'SIZE_GRID', takenOut: false, order: { number: { in: ['SEED-SO-0001', 'SEED-SO-0002'] } }, sizes: { some: {} } },
        orderBy: [{ orderId: 'asc' }, { seq: 'asc' }],
        distinct: ['orderId'],
        take: 2,
        select: { id: true, orderId: true, companyId: true, partyId: true, styleId: true, colourwayId: true, sizes: { select: { size: true }, orderBy: { id: 'asc' }, take: 1 } },
      })
      if (lines.length < 2) throw new Error('first-piece fixture: needs SEED-SO-0001 and SEED-SO-0002 (seed/sales.ts, seed/production.ts) of the same namespace')
      const site = await tx.site.findFirstOrThrow({ where: { kind: 'PLANT', companyId: lines[0]!.companyId }, orderBy: { id: 'asc' }, select: { id: true, companyId: true } })
      for (const [index, line] of lines.entries()) {
        const name = index === 0 ? 'open' : 'back'
        // The open one is the first row of the table.
        const pieceId = index === 0 ? `00000000${id(name).slice(8)}` : id(name)
        if (await tx.firstPiece.findUnique({ where: { id: pieceId }, select: { id: true } })) continue
        const size = line.sizes[0]!.size
        const workOrderId = id(`work-order:${name}`)
        await tx.workOrder.create({ data: { id: workOrderId, companyId: site.companyId, siteId: site.id, number: `SEED-WO-FIRST-${index + 1}`, kind: 'SIZE_GRID', styleId: line.styleId, partyId: line.partyId }, select: { id: true } })
        await tx.workOrderSize.create({ data: { id: id(`cell:${name}`), siteId: site.id, workOrderId, styleId: line.styleId, colourwayId: line.colourwayId, size, quantity: 1, salesOrderLineId: line.id, partyId: line.partyId }, select: { id: true } })
        await tx.firstPiece.create({ data: { id: pieceId, companyId: line.companyId, partyId: line.partyId, salesOrderId: line.orderId, salesOrderLineId: line.id, size, siteId: site.id, workOrderId }, select: { id: true } })
        if (name === 'back') await tx.firstPiece.update({ where: { id: pieceId }, data: { state: 'TAKEN_BACK', version: { increment: 1 } }, select: { id: true } })
      }
    }),
  )
}
