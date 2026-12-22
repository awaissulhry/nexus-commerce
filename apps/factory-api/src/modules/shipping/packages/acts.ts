import { ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { addressLine, addressProblems, afterChoice, asksCustomer, changesOf, choicesOf, lineAnswerProblems, type AddressInput, type CustomerChoice, type HeaderNow, type LineAnswerInput } from '@nexus/factory-domain/shipping-packages/answers'
import { isSamePiece } from '@nexus/factory-domain/shipping-packages/proposals'
import type { PackagePicture } from '@nexus/factory-domain/shipping-packages/picture'
import { customerMay, isPacked, officeMay, pieceKey, sendsNow, waitsFor, type PackageAddressFrom, type PackageCourier, type PackageMaker, type PackagePayer, type PackageStage, type PackageState, type RefusalCode } from '@nexus/factory-domain/shipping-packages/rules'
import type { PackageRule } from '@nexus/factory-domain/shipping-packages/transport'
import { namesAnotherCustomer, PACKAGE_REFUSALS } from '@nexus/factory-domain/shipping-packages/words'
import type { CommandTools } from '../../../core/command'
import { NothingChanged } from '../../../core/nothing-changed'
import { tenantOf } from '../cells'
import { NO_ANSWER, NOT_ANSWERED, rewriteLines, writeLines, type AskPlan } from './ask'
import { customerPieces, type CustomerPieces } from './pieces'
import { answerOf, freeFor, keepAll, outlookOf, type LineOutlook } from './propose'
import { ruleOf } from './rule'
import { settleShipments } from './settle'
import { agreedOf, boxesOfPackages, dateOf, dayOf, lineFacts, lockCustomer, readPackage, recordStep, refused, standing, stageOfPackage, stepsOf, type Actor, type BoxRow, type Locale, type PackageRow, type StepRow } from './store'

/**
 * Every act on a package, each inside ONE command of its caller (./portal.ts the customer, ./office.ts, ./floor.ts, ./handlers.ts the
 * app). Each does the same four things: reads the package and what it stands on under the locks, writes how it stands now, lets its
 * shipments follow (./settle.ts), and records the step with its picture. No act deletes anything; each has its way back.
 */

/** The package under its locks, with all an act looks at. */
interface Stand {
  readonly pack: PackageRow
  readonly boxes: readonly BoxRow[]
  readonly stage: PackageStage
  readonly packed: boolean
  readonly steps: readonly StepRow[]
}

/** The command holds the package's row (its record guard); then the customer's lock, before any piece is counted. */
async function standOf(tools: CommandTools, packageId: string): Promise<Stand> {
  const first = (await readPackage(tools.tx, packageId))!
  await lockCustomer(tools.tx, tenantOf(tools.context), first.partyId)
  const pack = (await readPackage(tools.tx, packageId))!
  const boxes = (await boxesOfPackages(tools.tx, [pack])).get(pack.id) ?? []
  return { pack, boxes, stage: stageOfPackage(pack, boxes), packed: isPacked(boxes), steps: (await stepsOf(tools.tx, [pack.id])).get(pack.id) ?? [] }
}

const headerNow = (pack: PackageRow): HeaderNow => ({
  courier: pack.courier,
  courierName: pack.courierName,
  payer: pack.payer,
  transportPrice: pack.transportPrice,
  wantedOn: dayOf(pack.wantedOn),
  leavesOn: dayOf(pack.leavesOn),
  address: pack.courier === 'COLLECTS' ? '' : addressLine({ name: pack.toName, lines: pack.toLines, postcode: pack.toPostcode, city: pack.toCity, country: pack.toCountry, phone: null }),
})
const headerOfPicture = (step: StepRow): HeaderNow => {
  const { header } = step.picture!
  return { courier: header.courier, courierName: header.courierName, payer: header.payer, transportPrice: step.transportPrice, wantedOn: header.wantedOn, leavesOn: header.leavesOn, address: header.courier === 'COLLECTS' ? '' : addressLine(header.to) }
}

/** The words an office types for a customer never name another one (the wall holds for typed words too). */
export async function assertNoOtherName(tools: Pick<CommandTools, 'tx'>, partyId: string, words: string | null | undefined): Promise<void> {
  if (!words?.trim()) return
  const others = await tools.tx.party.findMany({ where: { id: { not: partyId }, OR: [{ roles: { has: 'CUSTOMER' } }, { roles: { has: 'BRAND' } }] }, select: { code: true, legalName: true, tradeName: true } })
  if (namesAnotherCustomer(words, others.flatMap((party) => [party.code, party.legalName, party.tradeName ?? '']))) refused('OTHER_NAME')
}

// ---- asking -------------------------------------------------------------------------------------------------------------------------

/** A new package. The customer's own is ASKED; the office's (the customer called) is confirmed at once, its missing pieces as was said. */
export async function makePackage(tools: CommandTools, place: { readonly companyId: string; readonly partyId: string }, plan: AskPlan, by: Actor, madeBy: PackageMaker, labelFileId: string | null = null): Promise<PackageRow> {
  const id = newId()
  await tools.tx.package.create({
    data: { id, companyId: place.companyId, partyId: place.partyId, state: madeBy === 'OFFICE' ? 'CONFIRMED' : 'ASKED', madeBy, askedAt: tools.now, askedById: by.userId, createdById: by.userId, labelFileId, ...plan.header, ...(madeBy === 'OFFICE' ? { answeredAt: tools.now, answeredById: by.userId } : {}) },
    select: { id: true },
  })
  await writeLines(tools, id, place.partyId, plan.lines, 1)
  if (madeBy === 'OFFICE') {
    const pack = (await readPackage(tools.tx, id))!
    const { outlooks } = await lookAt(tools, pack)
    await writeAnswers(tools, pack, outlooks, outlooks.map((outlook) => asWasSaid(outlook, pack.whenNotReady)), 'OFFICE')
    await settleShipments(tools, id, { strict: true })
  }
  return (await recordStep(tools, id, { kind: 'ASKED', by, from: null, words: plan.header.word })).pack
}

/** What was said for the missing pieces when the office makes the package itself: nobody is asked again. */
function asWasSaid(outlook: LineOutlook, whenNotReady: PackageRow['whenNotReady']): LineAnswerInput {
  if (outlook.missing === 0) return keepAll(outlook.line)
  const same = outlook.proposals.find((proposal) => proposal.kind === 'SAME_PIECE')
  if (same) return answerOf(outlook.line.id, same)
  if (whenNotReady === 'SEND_REST') return { lineId: outlook.line.id, answer: 'LEFT_OUT', keeps: outlook.ready, instead: null, waitUntil: null }
  return { lineId: outlook.line.id, answer: 'WAIT_UNTIL', keeps: outlook.ready, instead: null, waitUntil: outlook.proposals.find((proposal) => proposal.kind === 'WAIT')?.waitUntil ?? null }
}

/** The customer changes its package: it is an ask again, and what the factory had planned for it is free. */
export async function changeAsk(tools: CommandTools, packageId: string, plan: AskPlan, by: Actor, locale: Locale): Promise<PackageRow> {
  const { pack, stage, packed } = await standOf(tools, packageId)
  if (packed) refused('BEING_PACKED', locale)
  if (!customerMay(stage, packed).change) refused('NOT_NOW', locale)
  const pieces = await rewriteLines(tools, pack, plan.lines)
  const { header } = plan
  const same =
    !pieces &&
    (['toFrom', 'toName', 'toLines', 'toPostcode', 'toCity', 'toCountry', 'toPhone', 'courier', 'courierName', 'whenNotReady', 'word'] as const).every((key) => header[key] === pack[key]) &&
    dayOf(header.wantedOn) === dayOf(pack.wantedOn)
  if (same && pack.state === 'ASKED') refused('NO_CHANGE', locale)
  // The customer's own label belongs to that way of sending: another way leaves it behind (the file stays on the package).
  await tools.tx.package.update({ where: { id: pack.id }, data: { ...header, ...NOT_ANSWERED, state: 'ASKED', askedAt: tools.now, askedById: by.userId, ...(header.courier === 'OWN_LABEL' ? {} : { labelFileId: null }) }, select: { id: true } })
  await settleShipments(tools, pack.id, { strict: false, locale })
  return (await recordStep(tools, pack.id, { kind: 'ASKED', by, from: pack.state, words: header.word })).pack
}

// ---- the factory's answer -----------------------------------------------------------------------------------------------------------------

export interface AnswerBody {
  /** The answer to each line that is not simply "as asked"; a line left out takes the app's best answer, as the card shows it. */
  readonly lines?: readonly LineAnswerInput[] | undefined
  readonly courier?: { readonly kind: PackageCourier; readonly name: string | null } | undefined
  readonly leavesOn?: BusinessDate | null | undefined
  readonly payer?: PackagePayer | undefined
  readonly transportPrice?: number | null | undefined
  readonly to?: (AddressInput & { readonly from: PackageAddressFrom }) | undefined
  readonly words?: string | null | undefined
}

async function lookAt(tools: CommandTools, pack: PackageRow): Promise<{ pieces: CustomerPieces; outlooks: LineOutlook[]; rule: PackageRule }> {
  const rule = await ruleOf(tools.tx, pack.companyId, pack.partyId)
  const pieces = await customerPieces(tools.tx, { companyId: pack.companyId, partyId: pack.partyId })
  return { rule, pieces, outlooks: await outlookOf(tools.tx, pack, pieces, rule, businessDate(tools.now)) }
}

async function writeAnswers(tools: CommandTools, pack: PackageRow, outlooks: readonly LineOutlook[], answers: readonly LineAnswerInput[], side: 'OFFICE' | 'FLOOR'): Promise<void> {
  const readyOn = new Map(outlooks.map((outlook) => [outlook.line.id, outlook.readyOn]))
  for (const answer of answers) {
    await tools.tx.packageLine.update({
      where: { id: answer.lineId },
      data: {
        answer: answer.answer,
        keeps: answer.keeps,
        insteadSalesOrderLineId: answer.instead?.salesOrderLineId ?? null,
        insteadSize: answer.instead?.size ?? null,
        insteadQuantity: answer.instead?.quantity ?? null,
        waitUntil: dateOf(answer.waitUntil),
        readyOn: answer.answer === 'KEEP' ? null : dateOf(readyOn.get(answer.lineId) ?? null),
        answeredBy: side,
      },
      select: { id: true },
    })
  }
  for (const line of pack.lines) {
    if (line.place !== 'OUR_WAREHOUSE' || answers.some((answer) => answer.lineId === line.id)) continue
    await tools.tx.packageLine.update({ where: { id: line.id }, data: { ...NO_ANSWER, answer: 'KEEP', keeps: line.quantity, answeredBy: side }, select: { id: true } })
  }
}

/** The answers checked against the customer's own pieces: another customer's piece and an unknown one get the same words. */
function checkedAnswers(pack: PackageRow, pieces: CustomerPieces, outlooks: readonly LineOutlook[], given: readonly LineAnswerInput[]): LineAnswerInput[] {
  const problems: Issue[] = []
  const free = new Map(freeFor(pack, pieces).map((piece) => [pieceKey(piece), piece]))
  const lines = new Map(pack.lines.map((line) => [line.id, lineFacts(line)]))
  const taken = new Map<string, number>()
  const out = given.map((answer, index) => {
    const at = `body/lines/${index}`
    const line = lines.get(answer.lineId)
    if (!line) {
      problems.push({ path: `${at}/lineId`, message: PACKAGE_REFUSALS.NOT_A_PIECE.en })
      return answer
    }
    problems.push(...lineAnswerProblems(line, answer, at))
    const ready = outlooks.find((outlook) => outlook.line.id === line.id)?.ready ?? line.quantity
    if (answer.keeps > ready) refused(answer.answer === 'KEEP' ? 'NOT_READY' : 'NOT_ENOUGH')
    if (!answer.instead) return answer
    const piece = free.get(pieceKey(answer.instead))
    if (!piece) {
      problems.push({ path: `${at}/instead`, message: PACKAGE_REFUSALS.NOT_A_PIECE.en })
      return answer
    }
    const key = pieceKey(piece)
    taken.set(key, (taken.get(key) ?? 0) + answer.instead.quantity)
    if (taken.get(key)! > piece.ready) refused('NOT_ENOUGH')
    const asked = pieces.byKey.get(pieceKey(line))
    const same = asked !== undefined && isSamePiece(asked, piece)
    if (answer.answer === 'SAME_PIECE' && !same) problems.push({ path: `${at}/answer`, message: PACKAGE_REFUSALS.NOT_THE_SAME.en })
    // The same product, colour and size is the same piece, however it was picked: it is told, not asked.
    return answer.answer === 'REPLACED' && same ? { ...answer, answer: 'SAME_PIECE' as const } : answer
  })
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'This answer can not go like this.', problems)
  return out
}

/** The answer a line has when nobody says otherwise: what stands already, all of it when it is ready, else the app's best. */
function ownAnswer(pack: PackageRow, outlook: LineOutlook): LineAnswerInput | null {
  const { line } = outlook
  if (pack.state !== 'ASKED' && line.answer !== null && line.answer !== 'KEEP') return { lineId: line.id, answer: line.answer, keeps: Math.min(line.keeps ?? 0, outlook.ready), instead: line.instead, waitUntil: line.waitUntil }
  if (outlook.missing === 0) return keepAll(line)
  const best = outlook.proposals[0]
  return best ? answerOf(line.id, best) : null
}

/**
 * The factory answers. `YES`: nothing in it needs the customer (else NEEDS_THEIR_YES); `CHANGE`: what needs the customer's yes waits for
 * it, all else is true at once. The pieces that go must be there; a piece in our warehouse goes on as it is.
 */
export async function answerPackage(tools: CommandTools, packageId: string, body: AnswerBody, how: 'YES' | 'CHANGE', by: Actor): Promise<PackageRow> {
  const { pack, stage, packed, steps } = await standOf(tools, packageId)
  const may = officeMay(stage, packed)
  if (how === 'YES' ? !may.yes : !may.change) refused('NOT_NOW')
  const { pieces, outlooks, rule } = await lookAt(tools, pack)
  const given = body.lines ?? []
  const own = outlooks.filter((outlook) => !given.some((answer) => answer.lineId === outlook.line.id)).map((outlook) => ownAnswer(pack, outlook) ?? refused('NOT_READY'))
  const answers = [...checkedAnswers(pack, pieces, outlooks, [...given, ...own])]
  const after = pack.lines.map((line) => {
    const answer = answers.find((entry) => entry.lineId === line.id)
    return answer ? { ...lineFacts(line), answer: answer.answer, keeps: answer.keeps, instead: answer.instead, waitUntil: answer.waitUntil } : { ...lineFacts(line), answer: 'KEEP' as const, keeps: line.quantity, instead: null, waitUntil: null }
  })
  if (after.every((line) => waitsFor(line) === 0 && sendsNow(line).length === 0)) refused('NOTHING_LEFT')
  await assertNoOtherName(tools, pack.partyId, body.words)

  const to = body.to
  const courier = body.courier
  if (to) {
    const problems = addressProblems(to, courier?.kind ?? pack.courier)
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  }
  const payer = body.payer ?? pack.payer
  const price = payer !== 'CUSTOMER' ? null : body.transportPrice !== undefined ? body.transportPrice : pack.payer === 'CUSTOMER' ? pack.transportPrice : null
  const header = {
    ...(to ? { toFrom: to.from, toName: to.name.trim(), toLines: to.lines.trim(), toPostcode: to.postcode?.trim() || null, toCity: to.city.trim(), toCountry: to.country?.trim() || null, toPhone: to.phone?.trim() || null } : {}),
    // The factory's own pick keeps "the factory picks": it is no change of what was asked.
    ...(courier ? (pack.courier === 'FACTORY_PICKS' && courier.kind === 'COURIER' ? { courierName: courier.name?.trim() || null } : { courier: courier.kind, courierName: courier.kind === 'COURIER' ? courier.name?.trim() || null : null, ...(courier.kind === 'OWN_LABEL' ? {} : { labelFileId: null }) }) : {}),
    payer,
    transportPrice: price,
    transportCurrency: price === null ? null : (pack.transportCurrency ?? (await currencyOf(tools, pack))),
    ...(body.leavesOn === undefined ? {} : { leavesOn: dateOf(body.leavesOn) }),
  }
  const agreed = agreedOf(steps)
  const next: PackageRow = { ...pack, ...header }
  const before = agreed ? headerOfPicture(agreed) : headerNow(pack)
  const changes = changesOf(before, headerNow(next), after, { whenNotReady: pack.whenNotReady, justTell: rule.justTell })
  const asks = asksCustomer(changes)
  if (how === 'YES' && asks) refused('NEEDS_THEIR_YES')
  if (how === 'CHANGE' && changes.length === 0 && !body.words?.trim() && body.leavesOn === undefined && pack.state !== 'ASKED') refused('NO_CHANGE')
  const state: PackageState = asks ? 'CHANGED' : 'CONFIRMED'
  await writeAnswers(tools, pack, outlooks, answers, 'OFFICE')
  await tools.tx.package.update({
    where: { id: pack.id },
    data: { ...header, state, answeredAt: tools.now, answeredById: by.userId, proposalId: null, remindedAt: null, ...(body.words === undefined ? {} : { answerWord: body.words?.trim() || null }) },
    select: { id: true },
  })
  if (state === 'CONFIRMED') await settleShipments(tools, pack.id, { strict: true, align: true })
  return (await recordStep(tools, pack.id, { kind: how === 'YES' ? 'YES' : 'CHANGED', by, from: pack.state, words: body.words ?? null })).pack
}

async function currencyOf(tools: CommandTools, pack: PackageRow): Promise<string> {
  const lines = await tools.tx.salesOrderLine.findFirst({ where: { id: { in: pack.lines.map((line) => line.salesOrderLineId) } }, select: { order: { select: { currency: true } } } })
  return lines?.order.currency ?? (await tools.tx.company.findUniqueOrThrow({ where: { id: pack.companyId }, select: { currency: true } })).currency
}

/** The factory says no, with a ready reason or words of its own. */
export async function refusePackage(tools: CommandTools, packageId: string, body: { readonly code: RefusalCode; readonly words?: string | null | undefined }, by: Actor): Promise<PackageRow> {
  const { pack, stage, packed } = await standOf(tools, packageId)
  if (!officeMay(stage, packed).no) refused('NOT_NOW')
  await assertNoOtherName(tools, pack.partyId, body.words)
  const words = body.words?.trim() || null
  if (body.code === 'OTHER' && words === null) throw new ValidationError('Write the reason: the customer reads it.', [{ path: 'body/words', message: 'The customer reads it.' }])
  await tools.tx.package.update({ where: { id: pack.id }, data: { state: 'REFUSED', refusalCode: body.code, refusalWords: words, answeredAt: tools.now, answeredById: by.userId, proposalId: null }, select: { id: true } })
  await settleShipments(tools, pack.id, { strict: false })
  return (await recordStep(tools, pack.id, { kind: 'NO', by, from: pack.state, words })).pack
}

// ---- the customer's answer -------------------------------------------------------------------------------------------------------------

/** Yes, send it so · wait for the asked pieces · send the rest: the change is agreed, the package goes to packing. */
export async function answerChange(tools: CommandTools, packageId: string, choice: CustomerChoice, by: Actor, locale: Locale): Promise<PackageRow> {
  const { pack } = await standOf(tools, packageId)
  if (pack.state !== 'CHANGED') refused('NOT_NOW', locale)
  const lines = pack.lines.map((line) => ({ ...lineFacts(line) }))
  if (!choicesOf(lines).includes(choice)) refused('NOT_OFFERED', locale)
  for (const line of afterChoice(lines, choice)) {
    const was = lines.find((entry) => entry.id === line.id)!
    if (was.answer === line.answer && was.instead === line.instead && was.waitUntil === line.waitUntil) continue
    await tools.tx.packageLine.update({ where: { id: line.id }, data: { answer: line.answer, insteadSalesOrderLineId: null, insteadSize: null, insteadQuantity: null, waitUntil: dateOf(line.waitUntil) }, select: { id: true } })
  }
  await tools.tx.package.update({ where: { id: pack.id }, data: { state: 'CONFIRMED', remindedAt: null, ...(choice === 'WAIT' ? { leavesOn: null } : {}) }, select: { id: true } })
  // What went away meanwhile joins later; the customer's yes is never lost for it.
  await settleShipments(tools, pack.id, { strict: false, align: true, locale })
  return (await recordStep(tools, pack.id, { kind: 'YES', by, from: 'CHANGED' })).pack
}

// ---- the way back --------------------------------------------------------------------------------------------------------------------------

/** The customer takes its package back: the pieces are free again. Until the first piece lies in a box. */
export async function takeBackAsk(tools: CommandTools, packageId: string, by: Actor, locale: Locale): Promise<PackageRow> {
  const { pack, stage, packed } = await standOf(tools, packageId)
  if (packed) refused('BEING_PACKED', locale)
  if (!customerMay(stage, packed).takeBack) refused('NOT_NOW', locale)
  await tools.tx.package.update({ where: { id: pack.id }, data: { state: 'TAKEN_BACK', proposalId: null, stopAskedAt: null }, select: { id: true } })
  await settleShipments(tools, pack.id, { strict: false, locale })
  return (await recordStep(tools, pack.id, { kind: 'TAKEN_BACK', by, from: pack.state })).pack
}

/**
 * The office takes its answer back. A change that waits for the customer: the package is as both agreed before. A yes: the customer's ask
 * again, its shipments are cancelled (also with pieces in a box; not once a label was bought, a delivery note issued, or it left).
 */
export async function takeBackAnswer(tools: CommandTools, packageId: string, words: string | null, by: Actor): Promise<PackageRow> {
  const { pack, stage, packed, steps } = await standOf(tools, packageId)
  if (!officeMay(stage, packed).takeBack) refused(stage === 'ON_THE_WAY' || stage === 'ARRIVED' || stage === 'CAME_BACK' ? 'LEFT' : 'NOT_NOW')
  await assertNoOtherName(tools, pack.partyId, words)
  if (pack.state === 'CHANGED') {
    const agreed = agreedOf(steps)
    if (agreed) return restore(tools, pack, agreed, { kind: 'TAKEN_BACK', by, words })
  }
  await tools.tx.packageLine.updateMany({ where: { packageId: pack.id, takenOutAt: null }, data: { ...NO_ANSWER } })
  await tools.tx.package.update({ where: { id: pack.id }, data: { ...NOT_ANSWERED, state: 'ASKED' }, select: { id: true } })
  await settleShipments(tools, pack.id, { strict: false })
  return (await recordStep(tools, pack.id, { kind: 'TAKEN_BACK', by, from: pack.state, words })).pack
}

/** "Open it again": a no becomes the customer's ask again. */
export async function openAgain(tools: CommandTools, packageId: string, by: Actor): Promise<PackageRow> {
  const { pack, stage, packed } = await standOf(tools, packageId)
  if (!officeMay(stage, packed).openAgain) refused('NOT_NOW')
  await tools.tx.packageLine.updateMany({ where: { packageId: pack.id, takenOutAt: null }, data: { ...NO_ANSWER } })
  await tools.tx.package.update({ where: { id: pack.id }, data: { ...NOT_ANSWERED, state: 'ASKED' }, select: { id: true } })
  // Its pieces may have gone into another package meanwhile: then it can not hold them again.
  await assertStillFree(tools, pack)
  return (await recordStep(tools, pack.id, { kind: 'TAKEN_BACK', by, from: pack.state })).pack
}

async function assertStillFree(tools: CommandTools, pack: PackageRow, locale: Locale = 'en'): Promise<void> {
  const pieces = await customerPieces(tools.tx, { companyId: pack.companyId, partyId: pack.partyId })
  for (const line of pack.lines) {
    if (line.place !== 'FACTORY') continue
    const row = pieces.byKey.get(pieceKey(line))
    const held = (row?.inPackages ?? []).reduce((sum, entry) => sum + entry.quantity, 0)
    if (!row || held > row.open + pieceOnBoxes(pieces, line)) refused('NOT_ENOUGH', locale)
  }
  const boxes = pack.lines.flatMap((line) => (line.warehouseShipmentId ? [line.warehouseShipmentId] : []))
  if (boxes.length > 0 && pieces.packages.some((other) => other.id !== pack.id && other.lines.some((line) => line.warehouseShipmentId !== null && boxes.includes(line.warehouseShipmentId)))) refused('NOT_ENOUGH', locale)
}
const pieceOnBoxes = (pieces: CustomerPieces, piece: { readonly salesOrderLineId: string; readonly size: string }): number =>
  [...pieces.boxes.values()].flat().reduce((sum, box) => (box.place === 'FACTORY' && (box.status === 'DRAFT' || box.status === 'PACKED') ? sum + box.lines.reduce((inner, line) => inner + (pieceKey(line) === pieceKey(piece) ? line.quantity : 0), 0) : sum), 0)

/**
 * Undo: the last act, by the side that did it, as long as nothing happened after it. The package stands again as in the picture before
 * it, and its shipments follow. What the other side was to hear waits longer than the button stands, so it never hears of it.
 */
export async function undoLast(tools: CommandTools, packageId: string, stepId: string, by: Actor, locale: Locale): Promise<PackageRow> {
  const { pack, steps } = await standOf(tools, packageId)
  const said = standing(steps)
  const last = steps.at(-1)
  if (!last || last.id !== stepId || last.side !== by.side || last.kind === 'UNDONE') refused('UNDO_LATE', locale)
  if (last.kind === 'PROPOSED') {
    await tools.tx.package.update({ where: { id: pack.id }, data: { proposalId: null }, select: { id: true } })
    return (await recordStep(tools, pack.id, { kind: 'UNDONE', by, from: pack.state, undoesId: last.id })).pack
  }
  const before = said[said.length - 2]
  if (!before) {
    // The first act of all, the package itself: it is taken back (by the customer who sent it, or the office that made it for them).
    return takeBackAsk(tools, packageId, by, locale)
  }
  return restore(tools, pack, before, { kind: 'UNDONE', by, undoesId: last.id, locale, agreed: agreedOf(said.slice(0, said.indexOf(before) + 1)) })
}

async function restore(
  tools: CommandTools,
  pack: PackageRow,
  step: StepRow,
  act: { readonly kind: 'UNDONE' | 'TAKEN_BACK'; readonly by: Actor; readonly undoesId?: string; readonly words?: string | null; readonly locale?: Locale; readonly agreed?: StepRow | null },
): Promise<PackageRow> {
  const { tx } = tools
  const picture = step.picture as PackagePicture
  const { header } = picture
  await tx.packageLine.updateMany({ where: { packageId: pack.id, takenOutAt: null, id: { notIn: picture.lines.map((line) => line.id) } }, data: { takenOutAt: tools.now } })
  for (const line of picture.lines) {
    await tx.packageLine.update({
      where: { id: line.id },
      data: { takenOutAt: null, answer: line.answer, keeps: line.keeps, insteadSalesOrderLineId: line.instead?.salesOrderLineId ?? null, insteadSize: line.instead?.size ?? null, insteadQuantity: line.instead?.quantity ?? null, waitUntil: dateOf(line.waitUntil), readyOn: dateOf(line.readyOn), answeredBy: line.answeredBy },
      select: { id: true },
    })
  }
  await tx.package.update({
    where: { id: pack.id },
    data: {
      state: header.state,
      toFrom: header.to.from,
      toName: header.to.name,
      toLines: header.to.lines,
      toPostcode: header.to.postcode,
      toCity: header.to.city,
      toCountry: header.to.country,
      toPhone: header.to.phone,
      courier: header.courier,
      courierName: header.courierName,
      labelFileId: header.labelFileId,
      payer: header.payer,
      transportPrice: step.transportPrice,
      transportCurrency: step.transportPrice === null ? null : (pack.transportCurrency ?? (await currencyOf(tools, pack))),
      wantedOn: dateOf(header.wantedOn),
      leavesOn: dateOf(header.leavesOn),
      whenNotReady: header.whenNotReady,
      word: header.word,
      answerWord: header.answerWord,
      refusalCode: header.refusalCode,
      refusalWords: header.refusalWords,
      proposalId: null,
      ...(header.state === 'ASKED' ? { answeredAt: null, answeredById: null } : {}),
    },
    select: { id: true },
  })
  const now = (await readPackage(tx, pack.id))!
  if (pack.state === 'TAKEN_BACK' || pack.state === 'REFUSED') await assertStillFree(tools, now, act.locale)
  const agreed = act.agreed?.toState === 'CONFIRMED' ? act.agreed.picture!.lines : []
  await settleShipments(tools, pack.id, { strict: false, align: true, ...(act.locale ? { locale: act.locale } : {}), ...(header.state === 'CHANGED' ? { agreed } : {}) })
  return (await recordStep(tools, pack.id, { kind: act.kind, by: act.by, from: pack.state, words: act.words ?? null, undoesId: act.undoesId ?? null })).pack
}

// ---- stop it --------------------------------------------------------------------------------------------------------------------------------

/** A first piece lies in a box: the customer can only ask. */
export async function askToStop(tools: CommandTools, packageId: string, words: string | null, by: Actor, locale: Locale): Promise<PackageRow> {
  const { pack, stage, packed } = await standOf(tools, packageId)
  if (!customerMay(stage, packed).stop) refused(customerMay(stage, packed).takeBack ? 'STOP_ONLY_PACKING' : 'LEFT', locale)
  if (pack.stopAskedAt !== null) throw new NothingChanged() // asked already: the office has it
  await tools.tx.package.update({ where: { id: pack.id }, data: { stopAskedAt: tools.now }, select: { id: true } })
  return (await recordStep(tools, pack.id, { kind: 'STOP_ASKED', by, from: pack.state, words })).pack
}

/** The office answers it: stopped (everything comes out, the package is taken back for the customer), or too late. */
export async function answerStop(tools: CommandTools, packageId: string, answer: 'STOP' | 'TOO_LATE', by: Actor): Promise<PackageRow> {
  const { pack } = await standOf(tools, packageId)
  if (pack.stopAskedAt === null) refused('NOT_NOW')
  if (answer === 'TOO_LATE') {
    await tools.tx.package.update({ where: { id: pack.id }, data: { stopAskedAt: null }, select: { id: true } })
    return (await recordStep(tools, pack.id, { kind: 'STOP_TOO_LATE', by, from: pack.state })).pack
  }
  await tools.tx.package.update({ where: { id: pack.id }, data: { state: 'TAKEN_BACK', stopAskedAt: null, proposalId: null }, select: { id: true } })
  await settleShipments(tools, pack.id, { strict: false })
  return (await recordStep(tools, pack.id, { kind: 'TAKEN_BACK', by, from: pack.state })).pack
}

// ---- the packing bench ------------------------------------------------------------------------------------------------------------------------

/** The bench puts the same piece of another order in, at once: the office reads it, the customer is told. */
export async function swapSamePiece(tools: CommandTools, packageId: string, body: { readonly lineId: string; readonly instead: { readonly salesOrderLineId: string; readonly size: string } }, by: Actor, locale: Locale): Promise<PackageRow> {
  const { pack } = await standOf(tools, packageId)
  if (pack.state !== 'CONFIRMED') refused('NOT_NOW', locale)
  const { pieces, outlooks } = await lookAt(tools, pack)
  const line = pack.lines.find((entry) => entry.id === body.lineId)
  const waiting = line ? waitsFor(lineFacts(line)) : 0
  if (!line || waiting === 0) refused('NOT_NOW', locale)
  const [answer] = checkedAnswers(pack, pieces, outlooks, [{ lineId: line.id, answer: 'REPLACED', keeps: line.keeps ?? 0, instead: { ...body.instead, quantity: waiting }, waitUntil: null }])
  if (answer!.answer !== 'SAME_PIECE') refused('NOT_THE_SAME', locale)
  await tools.tx.packageLine.update({ where: { id: line.id }, data: { answer: 'SAME_PIECE', insteadSalesOrderLineId: answer!.instead!.salesOrderLineId, insteadSize: answer!.instead!.size, insteadQuantity: waiting, waitUntil: null, answeredBy: 'FLOOR' }, select: { id: true } })
  await tools.tx.package.update({ where: { id: pack.id }, data: { proposalId: null }, select: { id: true } })
  await settleShipments(tools, pack.id, { strict: true, locale })
  return (await recordStep(tools, pack.id, { kind: 'SWAPPED', by, from: 'CONFIRMED' })).pack
}

/**
 * The bench proposes something else for a piece that is not there: another one, to wait, or to send without it. Nothing changes before the
 * office answers; when this customer's rule says so, it goes to the customer as a change at once.
 */
export async function proposeAnswer(tools: CommandTools, packageId: string, body: { readonly line: LineAnswerInput; readonly words: string | null }, by: Actor, locale: Locale): Promise<PackageRow> {
  const { pack } = await standOf(tools, packageId)
  if (pack.state !== 'CONFIRMED') refused('NOT_NOW', locale)
  const { pieces, outlooks, rule } = await lookAt(tools, pack)
  const [answer] = checkedAnswers(pack, pieces, outlooks, [body.line])
  await assertNoOtherName(tools, pack.partyId, body.words)
  if (rule.floorAsksCustomer) return answerPackage(tools, packageId, { lines: [answer!], ...(body.words ? { words: body.words } : {}) }, 'CHANGE', by)
  const picture: PackagePicture = {
    header: standingHeader(pack),
    lines: pack.lines.map((line) => ({ ...lineFacts(line), warehouseShipmentId: line.warehouseShipmentId, answeredBy: line.answeredBy, ...(line.id === answer!.lineId ? { answer: answer!.answer, keeps: answer!.keeps, instead: answer!.instead, waitUntil: answer!.waitUntil, answeredBy: 'FLOOR' as const, readyOn: outlooks.find((outlook) => outlook.line.id === line.id)?.readyOn ?? null } : {}) })),
  }
  const { stepId } = await recordStep(tools, pack.id, { kind: 'PROPOSED', by, from: 'CONFIRMED', words: body.words, picture })
  await tools.tx.package.update({ where: { id: pack.id }, data: { proposalId: stepId }, select: { id: true } })
  return (await readPackage(tools.tx, pack.id))!
}
const standingHeader = (pack: PackageRow): PackagePicture['header'] => ({
  state: pack.state,
  to: { from: pack.toFrom, name: pack.toName, lines: pack.toLines, postcode: pack.toPostcode, city: pack.toCity, country: pack.toCountry, phone: pack.toPhone },
  courier: pack.courier,
  courierName: pack.courierName,
  labelFileId: pack.labelFileId,
  payer: pack.payer,
  wantedOn: dayOf(pack.wantedOn),
  leavesOn: dayOf(pack.leavesOn),
  whenNotReady: pack.whenNotReady,
  word: pack.word,
  answerWord: pack.answerWord,
  refusalCode: null,
  refusalWords: null,
})

// ---- the app itself -----------------------------------------------------------------------------------------------------------------------------

/** Quality released a piece a confirmed package waits for: it joins the shipment. Answers how many did (0: nothing to do, no step). */
export async function joinReleased(tools: CommandTools, packageId: string, by: Actor): Promise<number> {
  const { pack } = await standOf(tools, packageId)
  if (pack.state !== 'CONFIRMED') return 0
  const before = lyingOn((await boxesOfPackages(tools.tx, [pack])).get(pack.id) ?? [])
  await settleShipments(tools, pack.id, { strict: false })
  const joined = lyingOn((await boxesOfPackages(tools.tx, [(await readPackage(tools.tx, pack.id))!])).get(pack.id) ?? []) - before
  if (joined > 0) await recordStep(tools, pack.id, { kind: 'JOINED', by, from: 'CONFIRMED' })
  return joined
}
const lyingOn = (boxes: readonly BoxRow[]): number => boxes.reduce((sum, box) => sum + (box.place === 'FACTORY' ? box.lines.reduce((inner, line) => inner + line.quantity, 0) : 0), 0)

/** The goods left while a piece was still waited for: that piece stays open on its order, and is free for another package. */
export async function leftWithout(tools: CommandTools, packageId: string, by: Actor): Promise<boolean> {
  const { pack, boxes } = await standOf(tools, packageId)
  if (pack.state !== 'CONFIRMED' || boxes.some((box) => box.place === 'FACTORY' && (box.status === 'DRAFT' || box.status === 'PACKED'))) return false
  const waiting = pack.lines.filter((line) => waitsFor(lineFacts(line)) > 0)
  if (waiting.length === 0) return false
  for (const line of waiting) await tools.tx.packageLine.update({ where: { id: line.id }, data: { answer: 'LEFT_OUT', waitUntil: null }, select: { id: true } })
  await recordStep(tools, pack.id, { kind: 'LEFT_WITHOUT', by, from: 'CONFIRMED' })
  return true
}

/** Its last shipment was cancelled by hand on the shipment's page: the yes is gone with it, the package is the customer's ask again. */
export async function yesIsGone(tools: CommandTools, packageId: string, by: Actor): Promise<boolean> {
  const { pack, boxes } = await standOf(tools, packageId)
  if (pack.state !== 'CONFIRMED' || boxes.length > 0 || !pack.lines.some((line) => sendsNow(lineFacts(line)).length > 0)) return false
  await tools.tx.packageLine.updateMany({ where: { packageId: pack.id, takenOutAt: null }, data: { ...NO_ANSWER } })
  await tools.tx.package.update({ where: { id: pack.id }, data: { ...NOT_ANSWERED, state: 'ASKED' }, select: { id: true } })
  await recordStep(tools, pack.id, { kind: 'TAKEN_BACK', by, from: 'CONFIRMED' })
  return true
}
