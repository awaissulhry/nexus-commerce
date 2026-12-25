/**
 * Notes on the days of the chart: the ones people write (`InsightsNote`, for everybody of the business), and two that come
 * by themselves: a sale started, and the last piece of a size that sells was sold.
 */
import prisma from '../../db.js'
import { shortName } from '../numbers/look-at.js'
import { businessPlace, dayOf, isDay, PeriodError, type Range } from '../numbers/period.js'
import type { SizeMap } from '../numbers/sizes.js'
import { saleWindowColumnsExist } from '../pim/sale-window.js'

export interface DayNote { id: string | null; day: string; text: string; kind: 'PERSON' | 'SALE_STARTED' | 'SOLD_OUT'; by: string | null }
const MAX_TEXT = 140
const MAX_AUTO = 6
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)

/** Families whose sale began on a day. The two date columns are not in the Prisma schema, and an old database can lack them (pim/sale-window.ts). */
async function salesStarted(range: Range): Promise<Array<{ day: string; id: string; name: string }>> {
  if (!(await saleWindowColumnsExist(prisma))) return []
  return prisma.$queryRaw`
    SELECT DISTINCT to_char(l."salePriceStart", 'YYYY-MM-DD') AS day, COALESCE(f.id, p.id) AS id, COALESCE(f.name, p.name) AS name
      FROM "ChannelListing" l JOIN "Product" p ON p.id = l."productId" LEFT JOIN "Product" f ON f.id = p."parentId"
     WHERE l."salePrice" IS NOT NULL AND p."deletedAt" IS NULL AND l."salePriceStart"::date >= ${range.firstDay}::date AND l."salePriceStart"::date <= ${range.lastDay}::date
     ORDER BY 1, 3`
}

export async function readNotes(range: Range, sizes: Pick<SizeMap, 'rows'>): Promise<DayNote[]> {
  const { timeZone } = await businessPlace()
  // A size that sells (3 pieces in 90 days) and has nothing left.
  const gone = sizes.rows.flatMap((row) => row.cells.filter((c) => c.stock === 0 && c.soldLong >= 3).map((c) => ({ id: c.productId, name: `${c.size ? `Size ${c.size} sold out: ` : 'Sold out: '}${shortName(row.name, row.colour)}` })))
  const [own, sales, last] = await Promise.all([
    prisma.insightsNote.findMany({ where: { deletedAt: null, day: { gte: asDate(range.firstDay), lte: asDate(range.lastDay) } }, orderBy: [{ day: 'asc' }, { createdAt: 'asc' }] }),
    salesStarted(range),
    gone.length ? prisma.stockMovement.groupBy({ by: ['productId'], where: { productId: { in: gone.map((g) => g.id) }, reason: { in: ['ORDER_PLACED', 'RESERVATION_CONSUMED'] }, change: { lt: 0 } }, _max: { createdAt: true } }) : Promise.resolve([]),
  ])
  const people = await prisma.userProfile.findMany({ where: { id: { in: [...new Set(own.map((n) => n.createdBy).filter((id): id is string => !!id))] } }, select: { id: true, displayName: true } })
  const nameOf = new Map(people.map((p) => [p.id, p.displayName]))
  const started = new Map<string, Map<string, string>>()
  for (const s of sales) started.set(s.day, (started.get(s.day) ?? new Map()).set(s.id, s.name))
  const auto: DayNote[] = [
    ...[...started].map(([day, names]): DayNote => { const [first] = names.values(); return { id: null, day, kind: 'SALE_STARTED', by: null, text: `Sale started: ${shortName(first)}${names.size > 1 ? ` and ${names.size - 1} more` : ''}` } }),
    ...last.flatMap((m): DayNote[] => { const day = m._max.createdAt && dayOf(m._max.createdAt, timeZone); return day && day >= range.firstDay && day <= range.lastDay ? [{ id: null, day, kind: 'SOLD_OUT', by: null, text: `${gone.find((g) => g.id === m.productId)!.name}` }] : [] }),
  ].sort((a, b) => b.day.localeCompare(a.day)).slice(0, MAX_AUTO)
  return [...own.map((n): DayNote => ({ id: n.id, day: n.day.toISOString().slice(0, 10), text: n.text, kind: 'PERSON', by: (n.createdBy && nameOf.get(n.createdBy)) || null })), ...auto].sort((a, b) => a.day.localeCompare(b.day))
}

export async function addNote(input: { day?: unknown; text?: unknown }, who: string | null): Promise<DayNote> {
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  if (typeof input.day !== 'string' || !isDay(input.day)) throw new PeriodError('Choose the day of the note.')
  if (!text) throw new PeriodError('Write the note first.')
  if (text.length > MAX_TEXT) throw new PeriodError(`A note can have at most ${MAX_TEXT} signs. This one has ${text.length}.`)
  const note = await prisma.insightsNote.create({ data: { day: asDate(input.day), text, createdBy: who } })
  return { id: note.id, day: input.day, text, kind: 'PERSON', by: null }
}

/** Taken away, or put back (Undo). False: there is no such note. */
export async function hideNote(id: string, hidden: boolean): Promise<boolean> {
  return (await prisma.insightsNote.updateMany({ where: { id }, data: { deletedAt: hidden ? new Date() : null } })).count > 0
}
