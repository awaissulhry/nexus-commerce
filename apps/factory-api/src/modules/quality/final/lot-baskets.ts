import { inWords, ConflictError, ValidationError } from '@nexus/factory-domain/core/errors'
import { basketsOfLot, entryOf, garmentsLookedAt, lotBasketsOf, numberLookedAt, type LotBasket } from '@nexus/factory-domain/quality/final/lots'
import type { ReleaseFacts } from '@nexus/factory-domain/quality/release/rules'
import type { InspectionRow, Reader } from './store'
import { atQuality, basketsOf, freeBaskets } from './waits-inspection'

const WORDS = {
  NOT_HERE: 'One of these baskets is not at Quality now, or was looked at already. Open the order again and pick from the baskets that are there.',
  MORE_THAN_LOT: 'These baskets hold more garments than the lot.',
  LESS_THAN_LOT: 'The lot is more than the garments in these baskets. Open the order again and pick the baskets that you check.',
  TAKEN: 'Another open inspection looks at every basket that waits here. Finish or cancel that one first.',
  NAME_THEM: 'Say which baskets this inspection looks at: more garments wait than this lot.',
} as const
const WORDS_IT: Readonly<Record<keyof typeof WORDS, string>> = {
  NOT_HERE: 'Uno di questi cesti ora non è alla Qualità, o è già stato controllato. Riapri l’ordine e scegli tra i cesti che ci sono.',
  MORE_THAN_LOT: 'In questi cesti ci sono più capi del lotto.',
  LESS_THAN_LOT: 'Il lotto è più grande dei capi in questi cesti. Riapri l’ordine e scegli i cesti che controlli.',
  TAKEN: 'Un’altra ispezione aperta guarda già tutti i cesti in attesa. Prima finiscila o annullala.',
  NAME_THEM: 'Indica quali cesti guarda questa ispezione: aspettano più capi di questo lotto.',
}

/**
 * The baskets an inspection of a lot looks at, as they are kept on it when it is opened (Inspection.lotBaskets): the ones the inspector named, or all
 * that it can look at (./waits-inspection.ts: at the quality step, or past it unchecked). An order with no basket there: an empty list, and such an
 * inspection releases nothing. Only one opened before this rule has no list at all (null), and keeps its number. Read inside the command that opens it, so nothing comes in between.
 */
export async function lotBasketsFor(db: Reader, lot: { readonly workOrderId: string; readonly lotSize: number; readonly named?: readonly string[] | undefined; readonly now: Date; /** The inspection itself, when it is open already. */ readonly inspectionId?: string }): Promise<{ readonly kept: LotBasket[]; readonly codes: string[] }> {
  const [order] = await atQuality(db, [lot.workOrderId])
  const others = (await db.inspection.findMany({ where: { workOrderId: lot.workOrderId, bundleId: null, status: 'OPEN' }, select: { id: true, number: true, lotSize: true, lotBaskets: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).filter((row) => row.id !== lot.inspectionId)
  const here = order ? [...order.baskets, ...order.gone] : []
  const taken = new Map(here.flatMap((basket) => others.flatMap((row) => (lotBasketsOf(row.lotBaskets).some((entry) => entry.bundleId === basket.bundleId) ? [[basket.bundleId, { code: basket.code, number: row.number }] as const] : []))))
  // Nobody named any: what is free, less what an older open inspection looks at by its number alone.
  const free = new Set(freeBaskets(order, others).map((basket) => basket.bundleId))
  const choice = basketsOfLot({ lotSize: lot.lotSize, here, named: lot.named, taken: lot.named ? new Set(taken.keys()) : new Set(here.flatMap((basket) => (free.has(basket.bundleId) ? [] : [basket.bundleId]))) })
  if (!choice.ok) {
    const [other] = lot.named ? lot.named.flatMap((id) => taken.get(id) ?? []) : taken.values()
    const words = choice.why === 'TAKEN' && other ? `Inspection ${other.number ?? ''} is open and looks at basket ${other.code} already. Finish or cancel that one first, or pick another basket.` : WORDS[choice.why]
    const it = choice.why === 'TAKEN' && other ? `L’ispezione ${other.number ?? ''} è aperta e guarda già il cesto ${other.code}. Prima finiscila o annullala, oppure scegli un altro cesto.` : WORDS_IT[choice.why]
    throw new ValidationError(words, [{ path: 'body/basketIds', ...inWords(words, it) }])
  }
  return { kept: choice.baskets.map(({ bundleId, garments }) => ({ bundleId, garments, at: lot.now.toISOString() })), codes: choice.baskets.map((basket) => basket.code) }
}

/** Asked at the signature of a PASS, behind the lock of the order's inspections: one of its baskets passed in another inspection since this one was opened. */
export async function refuseSecondPass(db: Reader, inspection: Pick<InspectionRow, 'id' | 'workOrderId' | 'lotBaskets'>): Promise<void> {
  const lot = lotBasketsOf(inspection.lotBaskets)
  if (lot.length === 0) return
  const passed = await db.inspection.findMany({ where: { workOrderId: inspection.workOrderId, status: 'PASSED', id: { not: inspection.id } }, select: { number: true, bundleId: true, lotBaskets: true, decidedAt: true } })
  for (const entry of lot) {
    const other = passed.find((row) => row.decidedAt !== null && row.decidedAt.getTime() > Date.parse(entry.at) && (row.bundleId === entry.bundleId || lotBasketsOf(row.lotBaskets).some((one) => one.bundleId === entry.bundleId)))
    if (!other) continue
    const code = (await db.bundle.findUnique({ where: { id: entry.bundleId }, select: { code: true } }))?.code ?? ''
    throw new ConflictError(`Basket ${code} passed in inspection ${other.number ?? ''} while this one was open. Cancel this one: its garments are looked at already.`, `Il cesto ${code} è già passato nel collaudo ${other.number ?? ''} mentre questo era aperto. Annulla questo: i suoi capi sono già stati controllati.`)
  }
}

interface ReleaseRow {
  readonly inspectionId: string
  readonly number: string | null
  readonly quantity: number
  readonly reversals: readonly { readonly quantity: number }[]
}
/** What a release still holds. */
const netOf = (release: ReleaseRow): number => release.quantity - release.reversals.reduce((sum, row) => sum + row.quantity, 0)

const LOOK = { id: true, bundleId: true, lotSize: true, lotBaskets: true, createdAt: true } as const
/** The baskets a look speaks of: its lot, or the one basket it is the check of. */
const namedBy = (look: { readonly bundleId: string | null; readonly lotSize: number; readonly lotBaskets: unknown; readonly createdAt: Date }): readonly LotBasket[] =>
  look.bundleId ? [{ bundleId: look.bundleId, garments: look.lotSize, at: look.createdAt.toISOString() }] : lotBasketsOf(look.lotBaskets)

/**
 * What the release of one colour and size reads of who looked at what, as the garments stand now:
 *
 *   looked   the garments THIS inspection looked at (a basket that went back since is looked at again) and how many it released; `nothing`: it names no
 *            basket. `before`: an older release still holds garments of it, and is taken back first. Undefined: opened before inspections named their
 *            baskets, so its number counts
 *   once     the garments ANY inspection or check looked at that passed, or that a release still stands from, each once: no release of this colour and size goes above them, so nobody releases the same
 *            garments from a second inspection. The number of an inspection of before the names is added as it is
 *   number   whether THIS inspection looked at the garment with that number (an inspection of before the names: at every one). MENDED: it did, and the
 *            basket went back to be mended since
 */
export async function looksOfCell(db: Reader, inspection: Pick<InspectionRow, 'id' | 'workOrderId' | 'bundleId' | 'lotSize' | 'lotBaskets'>, cellId: string): Promise<{
  readonly looked: NonNullable<ReleaseFacts['inspection']>['looked']
  readonly once: NonNullable<ReleaseFacts['cell']['looked']>
  readonly number: (serial: { readonly bundleId: string | null; readonly createdAt: Date }) => ReturnType<typeof numberLookedAt> | 'MENDED'
}> {
  const rows = (await basketsOf(db, [inspection.workOrderId])).filter((row) => row.bundle.workOrderSizeId === cellId)
  const baskets = rows.map((row) => ({ bundleId: row.bundle.id, from: row.from, garments: row.now, since: row.since }))
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: cellId }, select: { inspectionId: true, number: true, quantity: true, reversals: { select: { quantity: true } } }, orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }] })
  // Also one that did not pass, when garments released from it with a reason still stand: they are among the released ones.
  const from = releases.flatMap((release) => (netOf(release) > 0 ? [release.inspectionId] : []))
  const looks = await db.inspection.findMany({ where: { workOrderId: inspection.workOrderId, OR: [{ status: 'PASSED' }, { id: { in: [inspection.id, ...from] } }] }, select: LOOK })
  const lots = looks.map(namedBy)
  const byNumber = looks.reduce((sum, row) => sum + (row.bundleId === null && row.lotBaskets === null ? row.lotSize : 0), 0)
  const standing = releases.find((release) => netOf(release) > 0)
  const once = { garments: garmentsLookedAt(baskets, lots) + byNumber, release: standing?.number ?? null }
  if (!inspection.bundleId && inspection.lotBaskets === null) return { looked: undefined, once, number: () => 'YES' }
  const own = lots[looks.findIndex((row) => row.id === inspection.id)] ?? []
  // Whether the check of ONE basket still speaks of it: ./basket-check outdatedCheckOf.
  const stands = baskets.filter((basket) => {
    const entry = entryOf(own, basket)
    return entry !== undefined && (inspection.bundleId !== null || basket.since === null || Date.parse(entry.at) > basket.since.getTime())
  })
  const seen = new Set(stands.map((basket) => basket.bundleId))
  const named = new Set(baskets.flatMap((basket) => (entryOf(own, basket) ? [basket.bundleId] : [])))
  const number = (serial: { readonly bundleId: string | null; readonly createdAt: Date }) => {
    const given = { bundleId: serial.bundleId, at: serial.createdAt }
    const looked = numberLookedAt(given, baskets, seen)
    return looked === 'NO' && numberLookedAt(given, baskets, named) !== 'NO' ? 'MENDED' : looked
  }
  const released = releases.reduce((sum, release) => sum + (release.inspectionId === inspection.id ? release.quantity : 0), 0)
  const before = await stillReleased(db, inspection.id, stands, baskets, releases)
  const back = named.size > seen.size
  const failed = back && stands.length === 0 && (await lastLookFailed(db, inspection, baskets.filter((basket) => named.has(basket.bundleId))))
  return { looked: { garments: garmentsLookedAt(stands, [own]), released, ...(own.length === 0 ? { nothing: true } : {}), ...(back ? { back: true } : {}), ...(failed ? { failed: true } : {}), ...(before ? { before } : {}) }, once, number }
}

/** Whether the newest signed look at one of these baskets did not pass, and the basket was not sent back to be mended since. */
async function lastLookFailed(db: Reader, inspection: Pick<InspectionRow, 'id' | 'workOrderId'>, baskets: readonly CellBasket[]): Promise<boolean> {
  const others = await db.inspection.findMany({ where: { workOrderId: inspection.workOrderId, status: { in: ['PASSED', 'FAILED'] }, id: { not: inspection.id }, decidedAt: { not: null } }, select: { ...LOOK, status: true, decidedAt: true }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] })
  return baskets.some((basket) => {
    const last = others.find((row) => entryOf(namedBy(row), basket) !== undefined)
    return last?.status === 'FAILED' && (basket.since === null || last.decidedAt!.getTime() > basket.since.getTime())
  })
}

type CellBasket = { readonly bundleId: string; readonly from: readonly { readonly bundleId: string; readonly at: Date }[]; readonly garments: number; readonly since: Date | null }

/**
 * The garments of these baskets that an OLDER look released and nobody took back: they were sent back to be mended since, and looked at again. A release
 * names no basket, only how many: what it holds more than the baskets of its look that never went back is theirs. With the number of that release.
 */
async function stillReleased(
  db: Reader,
  inspectionId: string,
  mine: readonly CellBasket[],
  all: readonly CellBasket[],
  releases: readonly ReleaseRow[],
): Promise<{ readonly garments: number; readonly release: string | null } | null> {
  const olds = [...new Set(releases.flatMap((release) => (release.inspectionId !== inspectionId && netOf(release) > 0 ? [release.inspectionId] : [])))]
  if (olds.length === 0) return null
  const found: { garments: number; release: string | null }[] = []
  for (const look of await db.inspection.findMany({ where: { id: { in: olds } }, select: LOOK })) {
    const lot = namedBy(look)
    const wentBack = (basket: CellBasket) => {
      const entry = entryOf(lot, basket)
      return entry !== undefined && basket.since !== null && basket.since.getTime() >= Date.parse(entry.at)
    }
    const again = garmentsLookedAt(mine.filter(wentBack), [lot])
    if (again === 0) continue
    const own = releases.filter((release) => release.inspectionId === look.id && netOf(release) > 0)
    const over = own.reduce((sum, release) => sum + netOf(release), 0) - garmentsLookedAt(all.filter((basket) => !wentBack(basket)), [lot])
    if (over > 0) found.push({ garments: Math.min(over, again), release: own[0]?.number ?? null })
  }
  return found.length === 0 ? null : { garments: found.reduce((sum, row) => sum + row.garments, 0), release: found[0]!.release }
}
