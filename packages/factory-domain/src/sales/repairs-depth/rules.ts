import { said, inWords, type BothWords, type Issue } from '../../core/errors'
import { fitsDecimal, QUANTITY, toMinorUnits, UNIT_PRICE, type CurrencyCode, type MinorUnits } from '../../core/money'
import type { BusinessDate } from '../../core/time'
import { Dec, parseDecimal } from '../../tax/decimal'
import { isFinalRepair, stageWords, UNKNOWN_STYLE_WORDS, type RepairKind, type RepairStage } from '../repairs/rules'

/**
 * Repairs and alterations in depth (B-W2b-342; SAL-384 repair request form, SAL-385 damage photos at intake, SAL-387
 * repair quote from parts and labour, SAL-391 repair history per garment, SAL-393 alteration orders; follow-ups RR1:01
 * "The claim link offers Repair with its questions and damage photos", RR1:02 "The portal and the claim link make a
 * repair request"; design sales.returns rec "Repair order" › Intake & photos, Estimate; links.claim sec:details "Repair:
 * the work wanted — no payment data here", sec:photos "at least 2 for damage"). Pure, so the API and the screens share it.
 *
 *   the request    a repair or an alteration of one garment, from the office (B-W2a-57's create), the customer's portal or
 *                  a claim link (channel OFFICE | PORTAL | LINK, never changed): what is wrong (a repair's problem), the
 *                  work wanted ("add 2 cm to the sleeve": an alteration's, needed), the garment from what we delivered or
 *                  by the serial on its label; AWAITING_GOODS until it arrives. Its damage photos are files of the repair
 *                  of category DAMAGE_PHOTO (two at least for a repair, by the page; an alteration's fit photos optional).
 *   the estimate   revisions 1, 2, 3 … of parts and labour (quantity, labour minutes, price per unit to the customer, our
 *                  cost per unit: office only), DRAFT → SENT → ACCEPTED | DECLINED, or WITHDRAWN; ONE live (DRAFT or SENT)
 *                  per repair; a change after sending is a new revision that withdraws the sent one. Sending moves the
 *                  repair from received to estimated; the customer's yes (recorded by the office, or given in the portal)
 *                  moves it to approved. "Approved by the customer before work starts": while the newest estimate waits for
 *                  the answer, or the customer declined it, the repair is neither approved nor put into repair.
 *   the history    every repair, return and complaint of one garment by its serial (ours: GarmentSerial), newest first.
 *   an alteration  goes through the same flow; a protective garment (its style is PPE, an unknown style counts as one)
 *                  keeps its safety check: it goes back only after a passed check that its certificate still covers it.
 * Money only by grain: prices are the price grain, costs the cost grain; never in an event, a stage note or an audit row
 * without its marking. No worker's name: office people by id.
 */

export const ESTIMATE_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'WITHDRAWN'] as const
export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number]
export const ESTIMATE_LINE_KINDS = ['PART', 'LABOUR'] as const
export type EstimateLineKind = (typeof ESTIMATE_LINE_KINDS)[number]
export const ESTIMATE_ANSWERS = ['ACCEPTED', 'DECLINED'] as const
export type EstimateAnswer = (typeof ESTIMATE_ANSWERS)[number]
export const ANSWER_VIAS = ['LINK', 'PORTAL', 'OFFICE'] as const
export type AnswerVia = (typeof ANSWER_VIAS)[number]
export const REQUEST_CHANNELS = ['OFFICE', 'PORTAL', 'LINK'] as const
export type RequestChannel = (typeof REQUEST_CHANNELS)[number]
/** How a customer's request reached us from outside. */
export const OUTSIDE_CHANNELS = ['PORTAL', 'LINK'] as const
export type OutsideChannel = (typeof OUTSIDE_CHANNELS)[number]

/** The live estimate of a repair: at most one (the API's rule; the database's uniques cannot say it). */
export const LIVE_ESTIMATE: readonly EstimateStatus[] = Object.freeze(['DRAFT', 'SENT'])
export const FINAL_ESTIMATE: readonly EstimateStatus[] = Object.freeze(['ACCEPTED', 'DECLINED', 'WITHDRAWN'])

export const DEPTH_LIMITS = Object.freeze({
  /** An estimate line as the customer reads it (one line). */
  description: 500,
  customerNote: 2000,
  internalNote: 2000,
  declineReason: 1000,
  answeredByName: 200,
  /** How the office heard the customer's answer ("by phone with Ms Rossi"). */
  how: 500,
  workWanted: 2000,
  problem: 2000,
  serial: 60,
  size: 20,
  /** Lines on one estimate. */
  lines: 50,
  minutes: 100000,
  /** Photos of one repair from outside, at most (as a return's or a complaint's). */
  photos: 10,
  /** Damage photos a repair asks of the customer (the page checks; an alteration's are optional). */
  damagePhotos: 2,
  /** Repairs in the customer's list, at most. */
  list: 200,
})

const blank = (value: string | null | undefined): boolean => (value ?? '').trim() === ''
const longerThan = (value: string | null | undefined, max: number): boolean => (value ?? '').trim().length > max
const oneLine = (value: string): boolean => !/[\r\n]/.test(value)

// ---- the request ------------------------------------------------------------------------------------------------------

export interface RepairRequestShape {
  readonly kind: RepairKind
  readonly salesOrderLineId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly serial?: string | null | undefined
  readonly problem?: string | null | undefined
  readonly workWanted?: string | null | undefined
}

/**
 * What a request from outside needs, field by field (400 at body/<field>): the garment (an item we delivered, or the
 * serial on its label), a repair's problem ("what is wrong"), an alteration's work wanted; their lengths.
 */
export function requestProblems(body: RepairRequestShape): Issue[] {
  const problems: Issue[] = []
  if (blank(body.salesOrderLineId) && blank(body.serial)) problems.push({ path: 'body/salesOrderLineId', ...inWords('Pick the garment from what we delivered, or type the serial on its label.', 'Scegliete il capo tra quelli che vi abbiamo consegnato, o scrivete il numero di serie della sua etichetta.') })
  if (longerThan(body.serial, DEPTH_LIMITS.serial)) problems.push({ path: 'body/serial', ...inWords(`At most ${DEPTH_LIMITS.serial} characters.`, `Al massimo ${DEPTH_LIMITS.serial} caratteri.`) })
  else if (!blank(body.serial) && !oneLine(body.serial!)) problems.push({ path: 'body/serial', ...inWords('The serial is one line.', 'Il numero di serie sta su una riga.') })
  if (longerThan(body.size, DEPTH_LIMITS.size)) problems.push({ path: 'body/size', ...inWords(`At most ${DEPTH_LIMITS.size} characters.`, `Al massimo ${DEPTH_LIMITS.size} caratteri.`) })
  if (body.kind === 'REPAIR' && blank(body.problem)) problems.push({ path: 'body/problem', ...inWords('Say what is wrong with the garment.', 'Scrivete che cosa non va nel capo.') })
  if (longerThan(body.problem, DEPTH_LIMITS.problem)) problems.push({ path: 'body/problem', ...inWords(`At most ${DEPTH_LIMITS.problem} characters.`, `Al massimo ${DEPTH_LIMITS.problem} caratteri.`) })
  if (body.kind === 'ALTERATION' && blank(body.workWanted)) problems.push({ path: 'body/workWanted', ...inWords("Say the work you want (for example 'add 2 cm to the sleeves').", 'Scrivete il lavoro che volete (per esempio “maniche più lunghe di 2 cm”).') })
  if (longerThan(body.workWanted, DEPTH_LIMITS.workWanted)) problems.push({ path: 'body/workWanted', ...inWords(`At most ${DEPTH_LIMITS.workWanted} characters.`, `Al massimo ${DEPTH_LIMITS.workWanted} caratteri.`) })
  return problems
}

/**
 * The repair's `problem` (the database needs one): a repair's own words, else an alteration's work wanted (an
 * alteration's "what is wrong" is often the fit the work answers).
 */
export const problemOf = (body: Pick<RepairRequestShape, 'problem' | 'workWanted'>): string => (blank(body.problem) ? (body.workWanted ?? '').trim() : body.problem!.trim())

/** Photos may be added while the garment is not worked on yet (waiting, received, estimated). */
export const PHOTO_STAGES: readonly RepairStage[] = Object.freeze(['AWAITING_GOODS', 'RECEIVED', 'ESTIMATED'])

export function photosHeld(number: string, stage: RepairStage): string | null {
  if (PHOTO_STAGES.includes(stage)) return null
  return said(`Repair ${number} is ${stageWords(stage)}: photos are added before the work starts.`, `Riparazione ${number}: le foto si aggiungono prima che cominci il lavoro.`)
}

/** Damage photos a request asks for (design sec:photos "at least 2 for damage"; an alteration's fit photos optional). */
export const photosNeeded = (kind: RepairKind): number => (kind === 'REPAIR' ? DEPTH_LIMITS.damagePhotos : 0)

// ---- the estimate: lines and totals ---------------------------------------------------------------------------------

export interface EstimateLineShape {
  readonly kind: EstimateLineKind
  readonly itemId?: string | null | undefined
  readonly description: string
  /** A decimal string, Decimal(18,4), above 0. */
  readonly quantity: string
  /** LABOUR only: the minutes of the work, 1 to 100000. */
  readonly minutes?: number | null | undefined
  /** Price per unit to the customer, a decimal string Decimal(18,6), 0 or more. */
  readonly unitPrice: string
  /** Our cost per unit, a decimal string Decimal(18,6), 0 or more; none: not known. */
  readonly unitCost?: string | null | undefined
}

/** The problems of one line (paths under `path`, e.g. body/…). The database refuses the same, without the words. */
export function lineProblems(line: EstimateLineShape, path = 'body'): Issue[] {
  const problems: Issue[] = []
  const description = line.description.trim()
  if (description === '') problems.push({ path: `${path}/description`, ...inWords('Say what the part or the job is, as the customer reads it.', 'Scrivi che cos’è il ricambio o il lavoro, come lo legge il cliente.') })
  else if (description.length > DEPTH_LIMITS.description || !oneLine(description)) problems.push({ path: `${path}/description`, ...inWords(`One line of at most ${DEPTH_LIMITS.description} characters.`, `Una riga di al massimo ${DEPTH_LIMITS.description} caratteri.`) })
  const quantity = fitsDecimal(line.quantity, QUANTITY.precision, QUANTITY.scale) ? parseDecimal(line.quantity) : null
  if (!quantity || !quantity.greaterThan(0)) problems.push({ path: `${path}/quantity`, ...inWords('A quantity above 0 (at most 4 decimals).', 'Una quantità sopra 0 (al massimo 4 decimali).') })
  if (line.kind === 'LABOUR') {
    if (line.minutes === null || line.minutes === undefined || !Number.isInteger(line.minutes) || line.minutes < 1 || line.minutes > DEPTH_LIMITS.minutes) problems.push({ path: `${path}/minutes`, ...inWords(`The minutes of the work, 1 to ${DEPTH_LIMITS.minutes}.`, `I minuti di lavoro, da 1 a ${DEPTH_LIMITS.minutes}.`) })
    if (line.itemId) problems.push({ path: `${path}/itemId`, ...inWords('Labour names no item: an item is a part.', 'Il lavoro non ha un articolo: un articolo è un ricambio.') })
  } else if (line.minutes !== null && line.minutes !== undefined) problems.push({ path: `${path}/minutes`, ...inWords('A part has no minutes: put the work on its own labour line.', 'Un ricambio non ha minuti: metti il lavoro su una riga sua.') })
  const price = fitsDecimal(line.unitPrice, UNIT_PRICE.precision, UNIT_PRICE.scale) ? parseDecimal(line.unitPrice) : null
  if (!price || price.isNegative()) problems.push({ path: `${path}/unitPrice`, ...inWords('A price per unit of 0 or more (at most 6 decimals).', 'Un prezzo per unità di 0 o più (al massimo 6 decimali).') })
  if (line.unitCost !== null && line.unitCost !== undefined) {
    const cost = fitsDecimal(line.unitCost, UNIT_PRICE.precision, UNIT_PRICE.scale) ? parseDecimal(line.unitCost) : null
    if (!cost || cost.isNegative()) problems.push({ path: `${path}/unitCost`, ...inWords('A cost per unit of 0 or more (at most 6 decimals).', 'Un costo per unità di 0 o più (al massimo 6 decimali).') })
  }
  return problems
}

/** The line's total to the customer and our cost, in minor units of the estimate's currency (rounded once, half up). */
export function lineAmounts(line: Pick<EstimateLineShape, 'quantity' | 'unitPrice' | 'unitCost'>, currency: CurrencyCode): { amount: MinorUnits; costAmount: MinorUnits | null } {
  const quantity = new Dec(line.quantity)
  return {
    amount: toMinorUnits(quantity.times(new Dec(line.unitPrice)), currency),
    costAmount: line.unitCost === null || line.unitCost === undefined ? null : toMinorUnits(quantity.times(new Dec(line.unitCost)), currency),
  }
}

export interface LineTotals {
  readonly kind: EstimateLineKind
  readonly amount: MinorUnits
  readonly costAmount: MinorUnits | null
  readonly minutes: number | null
  readonly quantity: string
}

/**
 * The estimate's totals: to the customer (price), our cost (cost; null when a line's cost is not known), the parts' and
 * the labour's share, and the labour minutes (a job's minutes times its quantity).
 */
export function estimateTotals(lines: readonly LineTotals[]): { amount: MinorUnits; parts: MinorUnits; labour: MinorUnits; costAmount: MinorUnits | null; labourMinutes: number; lines: number } {
  let amount = 0
  let parts = 0
  let labour = 0
  let cost: number | null = 0
  let minutes = new Dec(0)
  for (const line of lines) {
    amount += line.amount
    if (line.kind === 'PART') parts += line.amount
    else {
      labour += line.amount
      minutes = minutes.plus(new Dec(line.quantity).times(line.minutes ?? 0))
    }
    cost = cost === null || line.costAmount === null ? null : cost + line.costAmount
  }
  return { amount, parts, labour, costAmount: lines.length === 0 ? null : cost, labourMinutes: Number(minutes.toDecimalPlaces(0, Dec.ROUND_HALF_UP).toFixed(0)), lines: lines.length }
}

// ---- the estimate: what may be done ---------------------------------------------------------------------------------

/** A new estimate may be drafted while the work has not started (also before the garment arrives: from its photos). */
export const DRAFT_STAGES: readonly RepairStage[] = Object.freeze(['AWAITING_GOODS', 'RECEIVED', 'ESTIMATED'])
/** It is sent once the garment is here (received: it moves to estimated; estimated: a new revision). */
export const SEND_STAGES: readonly RepairStage[] = Object.freeze(['RECEIVED', 'ESTIMATED'])

export interface EstimateFacts {
  readonly repairNumber: string
  readonly stage: RepairStage
  readonly revision: number
  readonly status: EstimateStatus
  readonly lines: number
  readonly validUntil: BusinessDate | null
  readonly today: BusinessDate
}

const label = (facts: Pick<EstimateFacts, 'repairNumber' | 'revision'>): BothWords => ({ en: `Estimate ${facts.revision} of repair ${facts.repairNumber}`, it: `Il preventivo ${facts.revision} della riparazione ${facts.repairNumber}` })

export function draftHeld(facts: { readonly repairNumber: string; readonly stage: RepairStage; readonly live: { readonly revision: number; readonly status: EstimateStatus } | null; readonly replaces?: boolean }): string | null {
  if (isFinalRepair(facts.stage)) return said(`Repair ${facts.repairNumber} is ${stageWords(facts.stage)}: it takes no estimate.`, `La riparazione ${facts.repairNumber} non prende un preventivo a questo punto.`)
  if (!DRAFT_STAGES.includes(facts.stage)) return said(`Repair ${facts.repairNumber} is ${stageWords(facts.stage)}: the estimate is made before the work starts.`, `Riparazione ${facts.repairNumber}: il preventivo si fa prima che cominci il lavoro.`)
  if (facts.live?.status === 'DRAFT') return said(`Estimate ${facts.live.revision} is a draft: change that one (one estimate at a time).`, `Il preventivo ${facts.live.revision} è una bozza: cambia quello (uno alla volta).`)
  if (facts.live?.status === 'SENT' && !facts.replaces) return said(`Estimate ${facts.live.revision} waits for the customer's answer: make the new one in its place (it is withdrawn), or wait for the answer.`, `Il preventivo ${facts.live.revision} aspetta la risposta del cliente: fai quello nuovo al suo posto (il vecchio è ritirato), o aspetta la risposta.`)
  return null
}

/** Lines and terms change only while the estimate is a draft (from sending on, it is what the customer saw). */
export function editHeld(facts: Pick<EstimateFacts, 'repairNumber' | 'revision' | 'status' | 'stage'>): string | null {
  if (isFinalRepair(facts.stage)) return said(`Repair ${facts.repairNumber} is ${stageWords(facts.stage)}: its estimate changes no more.`, `Il preventivo della riparazione ${facts.repairNumber} non cambia più.`)
  if (facts.status !== 'DRAFT') return said(`${label(facts).en} is ${statusWord(facts.status).en}: it changes no more (make a new version to change it).`, `${label(facts).it} è ${statusWord(facts.status).it}: non cambia più (per cambiarlo fai una versione nuova).`)
  return null
}

export function sendHeld(facts: EstimateFacts): string | null {
  const edit = editHeld(facts)
  if (edit) return edit
  if (!SEND_STAGES.includes(facts.stage)) return facts.stage === 'AWAITING_GOODS' ? said(`The garment of repair ${facts.repairNumber} has not arrived: send the estimate once it is here.`, `Il capo della riparazione ${facts.repairNumber} non è arrivato: manda il preventivo quando è qui.`) : said(`Repair ${facts.repairNumber} is ${stageWords(facts.stage)}: the estimate is sent before the work starts.`, `Riparazione ${facts.repairNumber}: il preventivo si manda prima che cominci il lavoro.`)
  if (facts.lines === 0) return said(`${label(facts).en} has no lines: add the parts and the work first.`, `${label(facts).it} non ha righe: prima aggiungi i ricambi e il lavoro.`)
  if (facts.lines > DEPTH_LIMITS.lines) return said(`${label(facts).en} has more than ${DEPTH_LIMITS.lines} lines.`, `${label(facts).it} ha più di ${DEPTH_LIMITS.lines} righe.`)
  if (facts.validUntil !== null && facts.validUntil < facts.today) return said(`${label(facts).en} was valid until ${facts.validUntil}: give it a later day.`, `${label(facts).it} è scaduto: scegli un giorno più avanti.`)
  return null
}

/** The customer's answer is recorded (or given) once sent, while the repair waits for it and by its last day. The office and the customer read it: neither "tu" nor "voi". */
export function answerHeld(facts: EstimateFacts): string | null {
  if (isFinalRepair(facts.stage)) return said(`Repair ${facts.repairNumber} is ${stageWords(facts.stage)}: its estimate is no longer answered.`, `Al preventivo della riparazione ${facts.repairNumber} non si risponde più.`)
  if (facts.status !== 'SENT') return facts.status === 'DRAFT' ? said(`${label(facts).en} is not sent yet.`, `${label(facts).it} non è ancora inviato.`) : said(`${label(facts).en} is ${statusWord(facts.status).en} already.`, `${label(facts).it} è già ${statusWord(facts.status).it}.`)
  if (facts.stage !== 'ESTIMATED') return said(`Repair ${facts.repairNumber} is ${stageWords(facts.stage)}: the estimate's answer is no longer asked.`, `Per la riparazione ${facts.repairNumber} la risposta al preventivo non serve più.`)
  if (facts.validUntil !== null && facts.validUntil < facts.today) return said(`${label(facts).en} was valid until ${facts.validUntil}: send a new version.`, `${label(facts).it} è scaduto: serve una versione nuova.`)
  return null
}

export function withdrawHeld(facts: Pick<EstimateFacts, 'repairNumber' | 'revision' | 'status' | 'stage'>): string | null {
  if (!LIVE_ESTIMATE.includes(facts.status)) return said(`${label(facts).en} is ${statusWord(facts.status).en}: only a draft or a sent estimate is withdrawn.`, `${label(facts).it} è ${statusWord(facts.status).it}: si ritira solo una bozza o un preventivo inviato.`)
  return null
}

const STATUS_WORDS: Readonly<Record<EstimateStatus, BothWords>> = Object.freeze({
  DRAFT: { en: 'a draft', it: 'una bozza' },
  SENT: { en: 'sent', it: 'inviato' },
  ACCEPTED: { en: 'accepted', it: 'accettato' },
  DECLINED: { en: 'declined', it: 'rifiutato' },
  WITHDRAWN: { en: 'withdrawn', it: 'ritirato' },
})
const statusWord = (status: EstimateStatus): BothWords => STATUS_WORDS[status]

/**
 * "Approved by the customer before work starts" (SAL-387; B-W2b-291's gap: the database does not refuse it): the newest
 * estimate that is not withdrawn decides. While it waits for the customer's answer (SENT) or the customer declined it, the
 * repair is not approved and not put into repair. A draft binds nothing yet (the customer has not seen it); with no
 * estimate, or an accepted one, the move is as before (W2a: a free repair, or a yes the office notes in words).
 */
export function workHeldByEstimate(repairNumber: string, to: 'APPROVED' | 'IN_REPAIR', newest: { readonly revision: number; readonly status: EstimateStatus } | null): string | null {
  if (!newest) return null
  const what = to === 'APPROVED' ? 'approved' : 'put into repair'
  if (newest.status === 'SENT') return said(`Estimate ${newest.revision} of repair ${repairNumber} waits for the customer's answer: record it (Estimate › Record the answer) before the repair is ${what}.`, `Il preventivo ${newest.revision} della riparazione ${repairNumber} aspetta la risposta del cliente: prima registrala (Preventivo › Registra la risposta).`)
  if (newest.status === 'DECLINED') return said(`The customer declined estimate ${newest.revision} of repair ${repairNumber}: make a new estimate, or send the garment back unrepaired.`, `Il cliente ha detto no al preventivo ${newest.revision} della riparazione ${repairNumber}: fai un preventivo nuovo, o rimanda il capo senza riparazione.`)
  return null
}

/** The newest estimate that is not withdrawn (the rule above reads it), from the repair's revisions. */
export function newestOf<T extends { readonly revision: number; readonly status: EstimateStatus }>(estimates: readonly T[]): T | null {
  return [...estimates].filter((estimate) => estimate.status !== 'WITHDRAWN').sort((a, b) => b.revision - a.revision)[0] ?? null
}

export const ESTIMATE_ACTIONS = ['edit', 'send', 'answer', 'withdraw', 'revise'] as const
export type EstimateAction = (typeof ESTIMATE_ACTIONS)[number]

/** Each action on an estimate: allowed, or held with the same words its route answers. */
export function estimateActions(facts: EstimateFacts & { readonly newest: boolean }): { action: EstimateAction; allowed: boolean; held: string | null }[] {
  const state = (action: EstimateAction, held: string | null) => ({ action, allowed: held === null, held })
  const revise = !facts.newest ? said(`${label(facts).en} is an older version.`, `${label(facts).it} è una versione vecchia.`) : draftHeld({ repairNumber: facts.repairNumber, stage: facts.stage, live: LIVE_ESTIMATE.includes(facts.status) ? { revision: facts.revision, status: facts.status } : null, replaces: true })
  return [state('edit', editHeld(facts)), state('send', sendHeld(facts)), state('answer', answerHeld(facts)), state('withdraw', withdrawHeld(facts)), state('revise', revise)]
}

// ---- the customer's view (portal, claim link) -----------------------------------------------------------------------

export const CUSTOMER_NEXT = ['SEND_GARMENT', 'WE_ESTIMATE', 'ANSWER_ESTIMATE', 'WE_DECIDE', 'WE_REPAIR', 'WE_CHECK', 'ON_ITS_WAY', 'DONE', 'CANCELLED'] as const
export type CustomerNext = (typeof CUSTOMER_NEXT)[number]

/**
 * The customer's next step (codes: the pages say them in their own words): send us the garment, we estimate, answer the
 * estimate (theirs), we decide after a decline, we repair, we check it, it is on its way back, done, cancelled.
 * `decided`: their return was looked at and the answer was "we repair it": no estimate is on its way until we begin one.
 */
export function customerNext(stage: RepairStage, newest: { readonly status: EstimateStatus } | null, decided = false): { code: CustomerNext; forYou: boolean } {
  switch (stage) {
    case 'AWAITING_GOODS':
      return { code: 'SEND_GARMENT', forYou: true }
    case 'RECEIVED':
      return { code: decided && newest === null ? 'WE_REPAIR' : 'WE_ESTIMATE', forYou: false }
    case 'ESTIMATED':
      return newest?.status === 'SENT' ? { code: 'ANSWER_ESTIMATE', forYou: true } : newest?.status === 'DECLINED' ? { code: 'WE_DECIDE', forYou: false } : { code: 'WE_ESTIMATE', forYou: false }
    case 'APPROVED':
    case 'IN_REPAIR':
      return { code: 'WE_REPAIR', forYou: false }
    case 'REPAIRED':
      return { code: 'WE_CHECK', forYou: false }
    case 'SHIPPED':
      return { code: 'DONE', forYou: false }
    case 'CANCELLED':
      return { code: 'CANCELLED', forYou: false }
  }
}

/** The customer may answer in the portal: a sent estimate, still waiting, by its last day; and the person sees prices. */
export function customerAnswerHeld(facts: EstimateFacts & { readonly seesPrices: boolean; readonly mayRequest: boolean; readonly preview: boolean }): string | null {
  if (facts.preview) return said('A preview reads the portal; it never acts for the customer.', 'Un’anteprima legge il portale; non fa mai niente al posto del cliente.')
  if (!facts.mayRequest) return said('Your access lets you follow your repairs, not answer an estimate: ask your admin for the right to ask.', 'Il vostro accesso segue le riparazioni, ma non risponde a un preventivo: chiedete il permesso al vostro amministratore.')
  if (!facts.seesPrices) return said('Your access does not show prices: the estimate is answered by someone who sees them.', 'Il vostro accesso non mostra i prezzi: al preventivo risponde chi li vede.')
  return answerHeld(facts)
}

// ---- the garment's safety check and its certificate (SAL-393) -------------------------------------------------------

export interface CoverFacts {
  readonly kind: RepairKind
  readonly required: boolean
  /** The style is known. */
  readonly styleKnown: boolean
  /** The certificate that covers the garment today, or null. */
  readonly certificateNumber: string | null
}

/**
 * The words of the record's safety rule: a protective garment (repaired or altered) goes back only after a passed check
 * that it still protects and that its certificate still covers it; an alteration keeps that check.
 */
export function coverWords(facts: CoverFacts): string {
  if (!facts.styleKnown) return UNKNOWN_STYLE_WORDS
  if (!facts.required) return said('Not a protective garment: it goes back without a safety check.', 'Non è un capo che protegge: torna indietro senza controllo di sicurezza.')
  const certificate = facts.certificateNumber ? ` that certificate ${facts.certificateNumber} still covers it` : ' that a certificate still covers it (none covers its style, colour and size today)'
  return facts.kind === 'ALTERATION'
    ? `An alteration of a protective garment keeps its safety check: it goes back only after a passed check that it still protects and${certificate}.`
    : `A protective garment: it goes back only after a passed safety check that it still protects and${certificate}.`
}
