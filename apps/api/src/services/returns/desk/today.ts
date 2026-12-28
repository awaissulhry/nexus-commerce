/** Returns › Scan in, before a scan: what waits on the table, what was checked today, and how long one takes. READ ONLY. */
import { gradeName, ODDS, placeOf, type OddId, type StationToday } from '@nexus/shared/returns'
import prisma from '../../../db.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { dayOf, startOf } from '../../numbers/period.js'
import { readProducts } from '../../numbers/products.js'
import { deskContext, readDesk } from './facts.js'
import { forViewer, openWhere, returnTabs, todoOrder } from './read.js'

/** A break is no check: two presses further apart than this say nothing about the time of one. */
const PAUSE_MS = 10 * 60_000
const NEXT = 12

/** The middle time between two checks of one person; null below three. PURE. */
export function secondsEach(times: ReadonlyArray<{ by: string | null; at: Date }>): number | null {
  const gaps: number[] = []
  const last = new Map<string, number>()
  for (const t of [...times].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const before = last.get(t.by ?? '')
    if (before !== undefined && t.at.getTime() - before <= PAUSE_MS) gaps.push(t.at.getTime() - before)
    last.set(t.by ?? '', t.at.getTime())
  }
  if (gaps.length < 3) return null
  gaps.sort((a, b) => a - b)
  return Math.round(gaps[Math.floor(gaps.length / 2)] / 1000)
}

type Checked = { conditionGrade: string | null; disposition: string | null; oddKind: string | null; quantity: number }
/** "New, Stock"; two grades: "1 New, Stock · 1 Not usable, Throw away". PURE. */
export function checkedWords(items: readonly Checked[]): string {
  const say = (i: Checked) => (i.oddKind ? ODDS[i.oddKind as OddId] ?? 'Not right' : [gradeName(i.conditionGrade), placeOf(i.disposition)?.short].filter(Boolean).join(', '))
  const by = new Map<string, number>()
  for (const i of items) by.set(say(i), (by.get(say(i)) ?? 0) + i.quantity)
  return by.size === 1 ? [...by.keys()][0] : [...by].map(([words, pieces]) => `${pieces} ${words}`).join(' · ')
}

/** GET /api/returns/desk/today */
export async function stationToday(viewer: Viewer, now = new Date()): Promise<StationToday> {
  const context = await deskContext(now)
  const { timeZone } = context.ctx.place
  const from = startOf(dayOf(now, timeZone), timeZone)
  const [{ desks }, done] = await Promise.all([
    readDesk(openWhere(now), { context, take: 2_000 }),
    prisma.return.findMany({ where: { inspectedAt: { gte: from, lte: now }, isFbaReturn: false }, orderBy: { inspectedAt: 'desc' }, take: 500, select: { id: true, rmaNumber: true, inspectedAt: true, checkedBy: true, items: { orderBy: { id: 'asc' }, select: { sku: true, productId: true, conditionGrade: true, disposition: true, oddKind: true, quantity: true } } } }),
  ])
  const waiting = desks.filter((d) => d.step === 'check').map((d) => d.row).sort(todoOrder(timeZone, now))
  const products = await readProducts(done.slice(0, 20).flatMap((r) => r.items[0]?.productId ?? []))
  return {
    readAt: now.toISOString(), checked: done.length, waiting: waiting.length, secondsEach: secondsEach(done.map((r) => ({ by: r.checkedBy, at: r.inspectedAt! }))), next: waiting.slice(0, NEXT).map((r) => forViewer(r, viewer)),
    done: done.slice(0, 20).map((r) => {
      const [first] = r.items
      const product = first?.productId ? products.get(first.productId) : undefined
      return { id: r.id, number: r.rmaNumber ?? r.id.slice(-8).toUpperCase(), name: product?.name ?? first?.sku ?? '', size: product?.size ?? null, words: checkedWords(r.items), at: r.inspectedAt!.toISOString() }
    }),
    tabs: await returnTabs(now, desks),
  }
}
