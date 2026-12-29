/**
 * Stock › Amazon FBA › Per centre, Aged, Unfulfillable (GET /api/stock/fba-centres): where our pieces lie at Amazon, how long, and
 * which of them Amazon cannot sell. From the nightly read (ingest.service.ts); read only, and no stock number comes from here.
 *
 *   centres       the last day of Amazon's book, per centre
 *   cannotSell    the same day, the pieces in another condition than sellable, with Amazon's word
 *   aged          pieces older than 180 days per market. With Pan-EU the same pieces can stand under several markets: never summed
 */
import prisma from '../../db.js'
import { readFbaReportState, type FbaReportState } from '../fba-reports/read-state.js'
import { readProductFaces } from '../stock/product-faces.service.js'
import { AMAZON_LEDGER_JOB, AMAZON_PANEU_FLAG } from './names.js'

interface Piece { sku: string; productId: string | null; name: string | null; variant: string | null; imageUrl: string | null }
export interface CentresAnswer {
  read: Omit<FbaReportState, 'summary'>
  /** The day the centre numbers are of (YYYY-MM-DD); null = Amazon's book was never read. */
  day: string | null
  centres: Array<{ centre: string; skus: number; sellable: number; cannotSell: number; inTransit: number }>
  cannotSell: Array<Piece & { centre: string; condition: string; pieces: number }>
  /** When the ages were read (ISO); null = never. */
  agedAt: string | null
  aged: Array<Piece & { marketplaceId: string; days181to270: number; days271to365: number; days365plus: number }>
}

/** "WAREHOUSE_DAMAGED" → "Damaged by Amazon". A word Nexus does not know stands as Amazon writes it. */
const CONDITIONS: Record<string, string> = {
  DEFECTIVE: 'Defective', CUSTOMER_DAMAGED: 'Damaged by a buyer', WAREHOUSE_DAMAGED: 'Damaged by Amazon', CARRIER_DAMAGED: 'Damaged by the carrier',
  DISTRIBUTOR_DAMAGED: 'Damaged before Amazon', EXPIRED: 'Expired', UNSELLABLE: 'Not sellable',
}
export const conditionWords = (raw: string): string => CONDITIONS[raw] ?? raw.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

const MOST = 500

export async function readCentres(now = new Date()): Promise<CentresAnswer> {
  const [last, { summary: _summary, ...read }] = await Promise.all([
    prisma.fbaLedgerMonth.groupBy({ by: ['connectionId'], _max: { throughDay: true } }),
    readFbaReportState(AMAZON_LEDGER_JOB, AMAZON_PANEU_FLAG, now),
  ])
  // Each account's own last day: a centre that is not in it any more holds nothing of ours.
  const days = last.flatMap((l) => (l._max.throughDay ? [{ connectionId: l.connectionId, throughDay: l._max.throughDay }] : []))
  const [balances, aged] = await Promise.all([
    days.length ? prisma.fbaLedgerMonth.findMany({ where: { OR: days, NOT: { AND: [{ endBalance: 0 }, { inTransit: 0 }] } }, select: { sku: true, productId: true, disposition: true, centre: true, endBalance: true, inTransit: true } }) : [],
    prisma.fbaAgedStock.findMany({
      where: { OR: [{ days181to270: { gt: 0 } }, { days271to365: { gt: 0 } }, { days365plus: { gt: 0 } }] },
      orderBy: [{ days365plus: 'desc' }, { days271to365: 'desc' }, { days181to270: 'desc' }, { sku: 'asc' }], take: MOST,
      select: { sku: true, productId: true, marketplaceId: true, days181to270: true, days271to365: true, days365plus: true, readAt: true },
    }),
  ])
  const agedAt = await prisma.fbaAgedStock.aggregate({ _max: { readAt: true } })
  const centres = new Map<string, { centre: string; skus: Set<string>; sellable: number; cannotSell: number; inTransit: number }>()
  const bad = new Map<string, { sku: string; productId: string | null; centre: string; condition: string; pieces: number }>()
  for (const b of balances) {
    const centre = b.centre || 'Centre not named'
    const c = centres.get(centre) ?? { centre, skus: new Set<string>(), sellable: 0, cannotSell: 0, inTransit: 0 }
    c.skus.add(b.sku)
    c.inTransit += b.inTransit
    if (b.disposition === 'SELLABLE') c.sellable += b.endBalance
    else {
      c.cannotSell += b.endBalance
      if (b.endBalance > 0) {
        const key = `${b.sku}|${centre}|${b.disposition}`
        const row = bad.get(key) ?? { sku: b.sku, productId: b.productId, centre, condition: conditionWords(b.disposition), pieces: 0 }
        row.pieces += b.endBalance
        bad.set(key, row)
      }
    }
    centres.set(centre, c)
  }
  const worst = [...bad.values()].sort((a, b) => b.pieces - a.pieces || a.sku.localeCompare(b.sku)).slice(0, MOST)
  const faces = await readProductFaces([...worst, ...aged].map((r) => r.productId))
  const piece = (r: { sku: string; productId: string | null }): Piece => {
    const face = r.productId ? faces.get(r.productId) : undefined
    return { sku: face?.sku ?? r.sku, productId: r.productId, name: face?.name ?? null, variant: face?.variant ?? null, imageUrl: face?.imageUrl ?? null }
  }
  return {
    read,
    day: days.length ? days.reduce((d, x) => (x.throughDay > d ? x.throughDay : d), days[0]!.throughDay).toISOString().slice(0, 10) : null,
    centres: [...centres.values()].map(({ skus, ...c }) => ({ ...c, skus: skus.size })).sort((a, b) => b.sellable - a.sellable || a.centre.localeCompare(b.centre)),
    cannotSell: worst.map((r) => ({ ...piece(r), centre: r.centre, condition: r.condition, pieces: r.pieces })),
    agedAt: agedAt._max.readAt?.toISOString() ?? null,
    aged: aged.map((a) => ({ ...piece(a), marketplaceId: a.marketplaceId, days181to270: a.days181to270, days271to365: a.days271to365, days365plus: a.days365plus })),
  }
}
