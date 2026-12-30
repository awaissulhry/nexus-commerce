import { DomainError } from '@nexus/factory-domain/core/errors'
import { RETURN_STATUSES } from '@nexus/factory-domain/purchasing/claims/rules'
import { allReplaced, replaces, worthPerBaseOf, type ClaimedGoods, type Replaces } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools } from '../../../core/command'
import type { Reader } from '../store'

/**
 * New goods for bad ones. A claim that asks the supplier for new goods waits for them; when they come without an order, the app knows what they are:
 * they answer the claim (PurchaseOrderLine.replacesClaimId), no invoice comes for them, and they are worth what the bad ones were (factory-domain
 * purchasing/price-after `replaces`). What a claim still waits for is counted from the order lines that answer it, so a line that gets a price after
 * all, or whose delivery is taken back, counts no more by itself.
 */

const keyOf = (row: { readonly itemId: string; readonly itemColourId: string | null }): string => `${row.itemId}|${row.itemColourId ?? ''}`

interface Counted {
  quantity: Decimal
  hides: number
  replaced: Decimal
  replacedHides: number
  worth: Decimal
  worthOf: Decimal
}

/** What these claims asked for and got, by claim and by material and colour. */
export async function claimedGoods(db: Reader, claimIds: readonly string[], /** Not counted: the order line that is written now. */ but: readonly string[] = []): Promise<ReadonlyMap<string, ReadonlyMap<string, ClaimedGoods>>> {
  if (claimIds.length === 0) return new Map()
  const lines = await db.supplierClaimLine.findMany({
    where: { claimId: { in: [...claimIds] } },
    select: {
      claimId: true,
      itemId: true,
      itemColourId: true,
      hideId: true,
      baseQuantity: true,
      unitCost: true,
      item: { select: { currency: true } },
      move: { select: { valuations: { select: { unitCost: true } } } },
      receiptLine: { select: { hideCount: true, baseQuantity: true, purchaseOrderLine: { select: { uom: true, unitPrice: true, quantity: true, baseQuantity: true, noInvoice: true, worthPerBase: true, purchaseOrder: { select: { currency: true } } } } } },
      claim: { select: { currency: true } },
    },
  })
  const came = await db.purchaseOrderLine.findMany({
    where: { replacesClaimId: { in: [...claimIds] }, id: { notIn: [...but] }, cancelledAt: null, purchaseOrder: { is: { status: { not: 'CANCELLED' } } } },
    select: { replacesClaimId: true, itemId: true, itemColourId: true, baseQuantity: true, receiptLines: { select: { hideCount: true } } },
  })
  const counted = new Map<string, Map<string, Counted>>()
  const of = (claimId: string, key: string): Counted => {
    const claim = counted.get(claimId) ?? new Map<string, Counted>()
    counted.set(claimId, claim)
    const row = claim.get(key) ?? { quantity: new Dec(0), hides: 0, replaced: new Dec(0), replacedHides: 0, worth: new Dec(0), worthOf: new Dec(0) }
    claim.set(key, row)
    return row
  }
  for (const line of lines) {
    const row = of(line.claimId, keyOf(line))
    row.quantity = row.quantity.plus(line.baseQuantity.toString())
    row.hides += line.hideId === null ? 0 : 1
    // What it left the stock with; else what its delivery cost; else what the claim asks for it.
    const bought = line.receiptLine?.purchaseOrderLine ?? null
    const worth = line.move?.valuations[0]?.unitCost.toString() ?? (bought ? worthPerBaseOf(bought, bought.purchaseOrder.currency, line.item.currency, line.receiptLine) : null) ?? (line.claim.currency === line.item.currency ? (line.unitCost?.toString() ?? null) : null)
    if (worth === null) continue
    row.worth = row.worth.plus(new Dec(worth).times(line.baseQuantity.toString()))
    row.worthOf = row.worthOf.plus(line.baseQuantity.toString())
  }
  for (const line of came) {
    const row = of(line.replacesClaimId!, keyOf(line))
    row.replaced = row.replaced.plus(line.baseQuantity.toString())
    row.replacedHides += line.receiptLines.reduce((sum, receipt) => sum + (receipt.hideCount ?? 0), 0)
  }
  return new Map(
    [...counted].map(([claimId, rows]) => [
      claimId,
      new Map(
        [...rows].map(([key, row]) => [
          key,
          { quantity: row.quantity.toFixed(4), hides: row.hides, replaced: row.replaced.toFixed(4), replacedHides: row.replacedHides, worthPerBase: row.worthOf.greaterThan(0) ? row.worth.dividedBy(row.worthOf).toFixed(6) : null },
        ]),
      ),
    ]),
  )
}

export interface Came {
  readonly id: string
  readonly itemId: string
  readonly itemColourId: string | null
  /** In the material's base unit. */
  readonly quantity: string
  readonly hides: number
}
export interface Answered {
  readonly claim: { readonly id: string; readonly number: string }
  readonly replaces: Replaces
}

/** For each of these things the claim of this supplier that waits for goods like it, the oldest first; one that it surely answers before one it does not. */
export async function claimsAnswered(db: Reader, scope: { readonly companyId: string; readonly siteId: string; readonly partyId: string }, things: readonly Came[]): Promise<ReadonlyMap<string, Answered>> {
  const claims = await db.supplierClaim.findMany({
    where: { ...scope, remedy: 'REPLACEMENT', status: { in: [...RETURN_STATUSES] }, lines: { some: { itemId: { in: things.map((thing) => thing.itemId) } } } },
    select: { id: true, number: true },
    orderBy: [{ sentAt: 'asc' }, { number: 'asc' }],
    take: 50,
  })
  const goods = new Map([...(await claimedGoods(db, claims.map((claim) => claim.id), things.map((thing) => thing.id)))].map(([id, rows]) => [id, new Map(rows)]))
  const found = new Map<string, Answered>()
  for (const thing of things) {
    const asked = claims.flatMap((claim) => {
      const claimed = goods.get(claim.id)?.get(keyOf(thing))
      const answer = claimed ? replaces(claimed, thing) : null
      return answer ? [{ claim, replaces: answer }] : []
    })
    const one = asked.find((entry) => entry.replaces.fits) ?? asked[0]
    if (!one) continue
    found.set(thing.id, one)
    // The next thing of the same delivery finds what this one leaves.
    const claimed = goods.get(one.claim.id)!.get(keyOf(thing))!
    if (one.replaces.fits) goods.get(one.claim.id)!.set(keyOf(thing), { ...claimed, replaced: new Dec(claimed.replaced).plus(thing.quantity).toFixed(4), replacedHides: claimed.replacedHides + thing.hides })
  }
  return found
}

/**
 * Inside the command that writes it: what the goods are worth as an answer to this claim, its row taken, so two deliveries never answer the same goods.
 * Refused when the claim was settled meanwhile, or waits for other goods.
 */
export async function takeReplacement(tools: CommandTools, scope: { readonly companyId: string; readonly siteId: string; readonly partyId: string }, claimId: string, thing: Came): Promise<string> {
  const { tx } = tools
  await tx.$queryRaw`SELECT id FROM "SupplierClaim" WHERE id = ${claimId}::uuid FOR UPDATE`
  const claim = await tx.supplierClaim.findFirst({ where: { id: claimId, ...scope }, select: { number: true, status: true, remedy: true } })
  const claimed = claim && claim.remedy === 'REPLACEMENT' && (RETURN_STATUSES as readonly string[]).includes(claim.status) ? (await claimedGoods(tx, [claimId], [thing.id])).get(claimId)?.get(keyOf(thing)) : undefined
  const answer = claimed ? replaces(claimed, thing) : null
  if (answer?.fits) return answer.worthPerBase
  const words = `Claim ${claim?.number ?? ''} waits for no goods like these any more: read it again.`.replace('  ', ' ')
  throw new DomainError('conflict', words, [{ path: 'refusal/CLAIM_SETTLED', message: words }])
}

/** The deliveries whose goods answer these claims, and whether all of it is here. */
export async function newGoodsOf(db: Reader, claimIds: readonly string[]): Promise<ReadonlyMap<string, { deliveries: { id: string; number: string }[]; complete: boolean }>> {
  const goods = await claimedGoods(db, claimIds)
  const lines = await db.goodsReceiptLine.findMany({
    where: { purchaseOrderLine: { is: { replacesClaimId: { in: [...claimIds] }, cancelledAt: null, purchaseOrder: { is: { status: { notIn: ['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'] } } } } }, receipt: { is: { status: 'POSTED' } } },
    select: { purchaseOrderLine: { select: { replacesClaimId: true } }, receipt: { select: { id: true, number: true } } },
    orderBy: [{ receipt: { receivedAt: 'asc' } }, { id: 'asc' }],
  })
  const out = new Map<string, { deliveries: { id: string; number: string }[]; complete: boolean }>()
  for (const { purchaseOrderLine: line, receipt } of lines) {
    const claimId = line!.replacesClaimId!
    const row = out.get(claimId) ?? { deliveries: [], complete: [...(goods.get(claimId)?.values() ?? [])].every(allReplaced) }
    if (!row.deliveries.some((entry) => entry.id === receipt.id)) row.deliveries.push(receipt)
    out.set(claimId, row)
  }
  return out
}
