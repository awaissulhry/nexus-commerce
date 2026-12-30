import { inWords, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { addressProblems, wantedDayProblems, type AddressInput } from '@nexus/factory-domain/shipping-packages/answers'
import { heldPieces, PACKAGE_LIMITS, pieceKey, type PackageAddressFrom, type PackageCourier, type PackagePayer, type WhenNotReady } from '@nexus/factory-domain/shipping-packages/rules'
import type { PackageRule } from '@nexus/factory-domain/shipping-packages/transport'
import { PACKAGE_REFUSALS } from '@nexus/factory-domain/shipping-packages/words'
import type { CommandTools } from '../../../core/command'
import { customerPieces, freeInBox, warehouseBoxes, wholeIsFree } from './pieces'
import { transportFor } from './rule'
import { dateOf, lineFacts, refused, type Locale, type PackageRow, type Reader } from './store'

/**
 * What somebody asks a package for — the customer in the portal, or the office for a customer who called: read, checked against what is
 * free now, and written. One form for both doors, and for a new package as for a change of one.
 */

export interface AskBody {
  readonly lines: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  /** Whole shipments that lie in our warehouse. */
  readonly boxes: readonly string[]
  /** Some pieces of such a shipment: they go on their own, the rest stays there. */
  readonly boxPieces?: readonly { readonly shipmentId: string; readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[] | undefined
  readonly to: AddressInput & { readonly from: PackageAddressFrom }
  readonly courier: { readonly kind: PackageCourier; readonly name: string | null }
  readonly whenNotReady: WhenNotReady
  readonly wantedOn: BusinessDate | null
  readonly word: string | null
  /** The transport price as the person saw it before sending (minor units); left out by who sees no price. */
  readonly shownPrice?: number | null | undefined
}

export interface AskPlan {
  readonly lines: readonly { readonly place: 'FACTORY' | 'OUR_WAREHOUSE'; readonly warehouseShipmentId: string | null; readonly boxPieces: boolean; readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  readonly header: {
    readonly toFrom: PackageAddressFrom
    readonly toName: string
    readonly toLines: string
    readonly toPostcode: string | null
    readonly toCity: string
    readonly toCountry: string | null
    readonly toPhone: string | null
    readonly courier: PackageCourier
    readonly courierName: string | null
    readonly payer: PackagePayer
    readonly transportPrice: number | null
    readonly transportCurrency: string | null
    readonly wantedOn: Date | null
    readonly whenNotReady: WhenNotReady
    readonly word: string | null
  }
}

const blank = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value.trim())

/**
 * Checks an ask against the customer's pieces as they are now (`own`: the package being changed, whose pieces count as free for it). A
 * piece of another customer and an unknown one get the same words. `list`: only the couriers of this customer's list (the portal).
 */
export async function planAsk(
  db: Reader,
  place: { readonly companyId: string; readonly partyId: string },
  body: AskBody,
  rule: PackageRule,
  today: BusinessDate,
  options: { readonly own?: PackageRow | null; readonly list: boolean; readonly locale: Locale },
): Promise<AskPlan> {
  const { locale } = options
  const problems: Issue[] = [...addressProblems(body.to, body.courier.kind), ...wantedDayProblems(body.wantedOn, today)]
  const asked = new Map<string, { salesOrderLineId: string; size: string; quantity: number; index: number }>()
  body.lines.forEach((line, index) => {
    const key = pieceKey(line)
    asked.set(key, { salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: (asked.get(key)?.quantity ?? 0) + line.quantity, index: asked.get(key)?.index ?? index })
  })
  const boxIds = [...new Set(body.boxes)]
  const some = new Map<string, { shipmentId: string; salesOrderLineId: string; size: string; quantity: number; index: number }>()
  for (const [index, piece] of (body.boxPieces ?? []).entries()) {
    const key = `${piece.shipmentId}|${pieceKey(piece)}`
    some.set(key, { ...piece, quantity: (some.get(key)?.quantity ?? 0) + piece.quantity, index: some.get(key)?.index ?? index })
  }
  if (asked.size === 0 && boxIds.length === 0 && some.size === 0) problems.push({ path: 'body/lines', ...inWords(locale === 'it' ? 'Scegliete almeno un capo.' : 'Pick one piece at least.', 'Scegliete almeno un capo.') })
  if (body.courier.kind === 'COURIER') {
    const name = blank(body.courier.name)
    if (name === null) problems.push({ path: 'body/courier/name', ...inWords(locale === 'it' ? 'Quale corriere?' : 'Which courier?', 'Quale corriere?') })
    else if (options.list && !rule.couriers.some((known) => known.toLowerCase() === name.toLowerCase())) problems.push({ path: 'body/courier/name', ...inWords(locale === 'it' ? 'Questo corriere non è nella vostra lista.' : 'This courier is not on your list.', 'Questo corriere non è nella vostra lista.') })
  }
  const pieces = await customerPieces(db, place)
  const mine = options.own ? heldPieces(options.own.state, options.own.lines.map(lineFacts)) : new Map<string, { quantity: number }>()
  const notAPiece = PACKAGE_REFUSALS.NOT_A_PIECE[locale]
  let short = false
  for (const [key, line] of asked) {
    const row = pieces.byKey.get(key)
    if (!row) problems.push({ path: `body/lines/${line.index}`, message: notAPiece })
    else if (line.quantity > row.ready + row.soon + (mine.get(key)?.quantity ?? 0)) short = true
  }
  const named = [...new Set([...boxIds, ...[...some.values()].map((piece) => piece.shipmentId)])]
  const inWarehouse = named.length > 0 ? new Map((await warehouseBoxes(db, place, pieces.packages, named)).map((box) => [box.shipmentId, box])) : new Map<string, never>()
  const own = options.own?.id ?? null
  for (const [index, boxId] of boxIds.entries()) {
    const box = inWarehouse.get(boxId)
    if (!box) problems.push({ path: `body/boxes/${index}`, message: notAPiece })
    else if (!wholeIsFree(box, own)) short = true
  }
  for (const piece of some.values()) {
    const box = inWarehouse.get(piece.shipmentId)
    const line = box?.lines.find((entry) => pieceKey(entry) === pieceKey(piece))
    // The same box whole and in pieces is no answer to "what goes".
    if (!box || !line || boxIds.includes(piece.shipmentId)) problems.push({ path: `body/boxPieces/${piece.index}`, message: notAPiece })
    else if (piece.quantity > freeInBox(box, line, own)) short = true
  }
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : locale === 'it' ? 'Il pacco non può partire così.' : 'The package can not go like this.', problems)
  if (short) refused('NOT_ENOUGH', locale)

  const lines: AskPlan['lines'] = [
    ...[...asked.values()].map((line) => ({ place: 'FACTORY' as const, warehouseShipmentId: null, boxPieces: false, salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: line.quantity })),
    ...boxIds.flatMap((boxId) => inWarehouse.get(boxId)!.lines.map((line) => ({ place: 'OUR_WAREHOUSE' as const, warehouseShipmentId: boxId, boxPieces: false, salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: line.quantity }))),
    ...[...some.values()].map((piece) => ({ place: 'OUR_WAREHOUSE' as const, warehouseShipmentId: piece.shipmentId, boxPieces: true, salesOrderLineId: piece.salesOrderLineId, size: piece.size, quantity: piece.quantity })),
  ]
  if (lines.length > PACKAGE_LIMITS.lines) throw new ValidationError(locale === 'it' ? 'Troppi capi diversi per un pacco solo.' : 'Too many different pieces for one package.', [{ path: 'body/lines', ...inWords(`At most ${PACKAGE_LIMITS.lines}.`, `Al massimo ${PACKAGE_LIMITS.lines}.`) }], 'Troppi capi diversi per un pacco solo.')
  const transport = await transportFor(db, { ...place, rule, courier: body.courier.kind, salesOrderLineIds: lines.map((line) => line.salesOrderLineId) })
  const price = transport.payer === 'CUSTOMER' ? transport.price : null
  if (body.shownPrice !== undefined && (body.shownPrice ?? null) !== price) refused('PRICE_CHANGED', locale)
  return {
    lines,
    header: {
      toFrom: body.to.from,
      toName: body.to.name.trim(),
      toLines: body.to.lines.trim(),
      toPostcode: blank(body.to.postcode),
      toCity: body.to.city.trim(),
      toCountry: blank(body.to.country),
      toPhone: blank(body.to.phone),
      courier: body.courier.kind,
      courierName: body.courier.kind === 'COURIER' ? blank(body.courier.name) : null,
      payer: transport.payer,
      transportPrice: price,
      transportCurrency: price === null ? null : transport.currency,
      wantedOn: dateOf(body.wantedOn),
      whenNotReady: body.whenNotReady,
      word: blank(body.word),
    },
  }
}

/** The answer columns of a line nobody answered yet, and of a header without the factory's answer. */
export const NO_ANSWER = Object.freeze({ answer: null, keeps: null, insteadSalesOrderLineId: null, insteadSize: null, insteadQuantity: null, waitUntil: null, readyOn: null, answeredBy: null })
export const NOT_ANSWERED = Object.freeze({ leavesOn: null, answerWord: null, refusalCode: null, refusalWords: null, answeredAt: null, answeredById: null, proposalId: null, stopAskedAt: null, remindedAt: null })

/** The lines of a new package. */
export async function writeLines(tools: CommandTools, packageId: string, partyId: string, lines: AskPlan['lines'], from: number): Promise<void> {
  for (const [index, line] of lines.entries()) {
    await tools.tx.packageLine.create({ data: { id: newId(), partyId, packageId, seq: from + index, ...line }, select: { id: true } })
  }
}

/**
 * The lines of a package the customer changes: a line asked just as before stays (without its answer), one that is gone or changed is
 * taken out (the row stays: the history names it) and what is new is added. Answers whether the pieces changed at all.
 */
export async function rewriteLines(tools: CommandTools, pack: PackageRow, lines: AskPlan['lines']): Promise<boolean> {
  const same = (a: AskPlan['lines'][number], b: PackageRow['lines'][number]): boolean => a.place === b.place && a.warehouseShipmentId === b.warehouseShipmentId && a.boxPieces === b.boxPieces && pieceKey(a) === pieceKey(b) && a.quantity === b.quantity
  const stays = pack.lines.filter((line) => lines.some((asked) => same(asked, line)))
  const gone = pack.lines.filter((line) => !stays.includes(line))
  const fresh = lines.filter((asked) => !stays.some((line) => same(asked, line)))
  if (gone.length > 0) await tools.tx.packageLine.updateMany({ where: { id: { in: gone.map((line) => line.id) } }, data: { takenOutAt: tools.now } })
  if (stays.length > 0) await tools.tx.packageLine.updateMany({ where: { id: { in: stays.map((line) => line.id) } }, data: { ...NO_ANSWER } })
  const last = await tools.tx.packageLine.findFirst({ where: { packageId: pack.id }, select: { seq: true }, orderBy: { seq: 'desc' } })
  await writeLines(tools, pack.id, pack.partyId, fresh, (last?.seq ?? 0) + 1)
  return gone.length > 0 || fresh.length > 0
}
