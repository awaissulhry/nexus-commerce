import { overrideIssues, overrideOutcome, OverrideNeededError, type CheckResult, type OverrideInput } from '../../core/overrides'
import { inWords, DomainError, type Issue } from '../../core/errors'
import { PACK_POINTS_NOT_TICKED } from '../../quality/final/rules'
import { PAPERS_NOT_ON_FILE } from '../../quality/release/rules'
import { ORDER_WARNING_KINDS, ORDER_WARNING_WORDS, type OrderWarningKind } from '../../sales/warnings/kinds'

/**
 * What is asked at the door the goods leave by: ONE answer for all of it, whichever door ("It left", "Pack…", "Send on", "Send pieces",
 * the customer who fetches). The most important first:
 *
 *   the papers of the law     a stop where the law holds, elsewhere a reason
 *   GARMENT_LABELS_OWED       garments that have no label yet, or one that nobody looked at: put it right, or a reason
 *   BOX_LABEL_AGAIN           a box whose label is not true any more (its address changed): a new one, or an answer of its own (withBoxAnswer)
 *   BOX_LABEL_OLD_ON          a box with an old label on it, or it may be, whose new one was sent and never called printed: the same answers, or
 *                             "The new label is on the box"
 *   BOX_LABEL_NOT_OUT         a box whose good label never came out of the printer: print it, or say that it is on the box
 *   NOTE_NOT_OUT              the delivery note that never came out of the paper printer: print it, or say that it is with the goods
 *   COURIER_LABEL_MISSING     a box that goes by courier without the courier's label, where a courier is connected: buy it, or say whose it is
 *   PACK_POINTS_NOT_TICKED    the tag, the paper for the user and the bag that nobody looked at: words about them (withPackAnswer)
 *   the others of the door    who fetched them, the customer's answer that is still to come
 *   the warnings of the order a payment, a price (sales/warnings/kinds): one press passes them
 *
 * A stop is passed by the override kit, a warning by its own list; the refusal names both kinds at once, so a page asks once. Pure.
 */
export const GARMENT_LABELS_OWED = 'GARMENT_LABELS_OWED'
export const BOX_LABEL_AGAIN = 'BOX_LABEL_AGAIN'
export const BOX_LABEL_OLD_ON = 'BOX_LABEL_OLD_ON'
export const BOX_LABEL_NOT_OUT = 'BOX_LABEL_NOT_OUT'
export const NOTE_NOT_OUT = 'NOTE_NOT_OUT'
export const COURIER_LABEL_MISSING = 'COURIER_LABEL_MISSING'
/** The answers that pass an old label, named beside the codes of the press: a new one was sent and is on the box; or somebody put it right by hand. */
export const BOX_LABEL_NEW_ON = 'BOX_LABEL_NEW_ON'
export const BOX_LABEL_BY_HAND = 'BOX_LABEL_BY_HAND'
/** The answer about a delivery note that never came out: it is with the goods all the same. */
export const NOTE_WITH_GOODS = 'NOTE_WITH_GOODS'
/** The answer that passes the tag, the paper and the bag that nobody looked at, named beside the codes of the press: the reason says something of them. */
export const PACK_POINTS_SAID = 'PACK_POINTS_SAID'
/** A label, or a delivery note, comes out in seconds. After this it did not: for the window that waits, and for the server that is asked later. */
export const LABEL_COMES_WITHIN_MS = 20_000

const FIRST: readonly string[] = [PAPERS_NOT_ON_FILE, GARMENT_LABELS_OWED, BOX_LABEL_AGAIN, BOX_LABEL_OLD_ON, BOX_LABEL_NOT_OUT, NOTE_NOT_OUT, COURIER_LABEL_MISSING]
const place = (code: string): number => (FIRST.includes(code) ? FIRST.indexOf(code) : FIRST.length)
/** The stops in the order a person reads them; those with no place of their own stay as they came. */
export const inDoorOrder = <T extends { readonly code: string }>(stops: readonly T[]): T[] => [...stops].sort((a, b) => place(a.code) - place(b.code))

const check = (code: string, said: { readonly en: string; readonly it: string }): CheckResult => ({ code, words: said.en, said, overridable: true })

/** The ready answer about garments without a label: who said it when they left the factory is not asked the same again at our own warehouse. */
export const LABELS_BY_CUSTOMER = Object.freeze({ en: 'The customer puts the labels on', it: 'Le etichette le mette il cliente' })
export const saysByCustomer = (reason: string): boolean => Object.values(LABELS_BY_CUSTOMER).some((words) => reason.includes(words))

/** Garments that leave and have no label yet, or one that nobody looked at (production/serials/owed: one question for both). Null: every label is on and good. */
export function labelsOwedCheck(owed: number, toLook = 0): CheckResult | null {
  if (owed <= 0 && toLook <= 0) return null
  const none = owed === 1 ? { en: '1 garment has no label yet.', it: '1 capo non ha ancora l’etichetta.' } : { en: `${owed} garments have no label yet.`, it: `${owed} capi non hanno ancora l’etichetta.` }
  const open = toLook === 1 ? { en: 'Nobody has looked at the label of 1 garment yet.', it: 'Nessuno ha ancora guardato l’etichetta di 1 capo.' } : { en: `Nobody has looked at the labels of ${toLook} garments yet.`, it: `Nessuno ha ancora guardato le etichette di ${toLook} capi.` }
  const said = [...(owed > 0 ? [none] : []), ...(toLook > 0 ? [open] : [])]
  return check(GARMENT_LABELS_OWED, { en: said.map((one) => one.en).join(' '), it: said.map((one) => one.it).join(' ') })
}

const listed = (boxes: readonly { readonly seq: number }[]): string => boxes.map((box) => box.seq).sort((a, b) => a - b).join(', ')

/** A box the door may ask about. `newSent`: its old label is on it or may be, and the new one was sent to a printer that never said "printed". */
export interface DoorBox {
  readonly seq: number
  readonly printedBefore: boolean
  readonly neverCame?: boolean
  readonly newSent?: boolean
}

/**
 * What the door says of the boxes' labels, three questions with a code each. The label is not true any more and no new one was sent. The new one was
 * sent and nobody called it printed: the old one may still be on the box. Or the only label never came out, with no old one on the box (`neverCame`):
 * "the label is on the box" answers this last one alone. A box nobody printed a label for is not asked about.
 */
export function boxLabelsCheck(boxes: readonly DoorBox[]): CheckResult[] {
  const never = boxes.filter((box) => box.neverCame)
  const old = boxes.filter((box) => box.printedBefore && !box.neverCame)
  const again = old.filter((box) => !box.newSent)
  const lost = old.filter((box) => box.newSent)
  const words = (code: string, of: readonly DoorBox[], one: { readonly en: string; readonly it: string }, more: { readonly en: string; readonly it: string }): CheckResult[] => (of.length === 0 ? [] : [check(code, of.length === 1 ? one : more)])
  return [
    ...words(
      BOX_LABEL_AGAIN,
      again,
      { en: `The label of box ${listed(again)} must be printed again: what it says is not true any more.`, it: `L’etichetta della scatola ${listed(again)} va stampata di nuovo: quello che dice non è più vero.` },
      { en: `The labels of boxes ${listed(again)} must be printed again: what they say is not true any more.`, it: `Le etichette delle scatole ${listed(again)} vanno stampate di nuovo: quello che dicono non è più vero.` },
    ),
    ...words(
      BOX_LABEL_OLD_ON,
      lost,
      { en: `The new label of box ${listed(lost)} has not come out of the printer. What the old one says is not true any more.`, it: `La nuova etichetta della scatola ${listed(lost)} non è uscita dalla stampante. Quello che dice la vecchia non è più vero.` },
      { en: `The new labels of boxes ${listed(lost)} have not come out of the printer. What the old ones say is not true any more.`, it: `Le nuove etichette delle scatole ${listed(lost)} non sono uscite dalla stampante. Quello che dicono le vecchie non è più vero.` },
    ),
    ...words(
      BOX_LABEL_NOT_OUT,
      never,
      { en: `The label of box ${listed(never)} did not come out of the printer.`, it: `L’etichetta della scatola ${listed(never)} non è uscita dalla stampante.` },
      { en: `The labels of boxes ${listed(never)} did not come out of the printer.`, it: `Le etichette delle scatole ${listed(never)} non sono uscite dalla stampante.` },
    ),
  ]
}

/** The delivery note was sent to a printer that never called it printed: goods do not travel without it. */
export const noteNotOutCheck = (number: string): CheckResult =>
  check(NOTE_NOT_OUT, { en: `Delivery note ${number} did not come out of the printer.`, it: `Il documento di trasporto ${number} non è uscito dalla stampante.` })

/** Boxes that go by courier and have no label of the courier: once they left, none can be bought. Null: every one has its own. */
export function courierLabelCheck(boxes: number): CheckResult | null {
  if (boxes <= 0) return null
  return check(COURIER_LABEL_MISSING, boxes === 1 ? { en: '1 box has no courier label.', it: '1 scatola non ha l’etichetta del corriere.' } : { en: `${boxes} boxes have no courier label.`, it: `${boxes} scatole non hanno l’etichetta del corriere.` })
}

/** The codes an answer about a label stands for; the codes of the questions themselves pass nothing. */
const ANSWERS: Readonly<Record<string, readonly string[]>> = { [BOX_LABEL_BY_HAND]: [BOX_LABEL_AGAIN, BOX_LABEL_OLD_ON], [BOX_LABEL_NEW_ON]: [BOX_LABEL_OLD_ON], [NOTE_WITH_GOODS]: [NOTE_NOT_OUT] }
const BY_ANSWER: readonly string[] = [BOX_LABEL_AGAIN, BOX_LABEL_OLD_ON, NOTE_NOT_OUT]
/**
 * What a press passes about old labels, and about a delivery note that never came out. A reason passes one only when the press names an answer about the LABEL: a reason given for something else
 * (the garments) never does. "The new label is on the box" holds only where a new one was sent.
 */
export function withBoxAnswer<T extends OverrideInput | null | undefined>(override: T): T {
  if (!override) return override
  return { ...override, codes: [...new Set(override.codes.filter((code) => !BY_ANSWER.includes(code)).flatMap((code) => ANSWERS[code] ?? [code]))] }
}

/** The same for the tag, the paper and the bag: "The customer puts the labels on" passes no missing bag, whoever sends it. */
export function withPackAnswer<T extends OverrideInput | null | undefined>(override: T): T {
  if (!override) return override
  const others = override.codes.filter((code) => code !== PACK_POINTS_NOT_TICKED && code !== PACK_POINTS_SAID)
  return { ...override, codes: override.codes.includes(PACK_POINTS_SAID) ? [...others, PACK_POINTS_NOT_TICKED] : others }
}

/** The path of a warning in the refusal (apps/factory-api platform/audit/passed-warnings says the same one). */
export const WARNING_ISSUE = 'warning/'

/** What the door still asks, after what the person passed: null when nothing is left. Stops and warnings stand in one refusal. */
export function doorRefusal(asked: { readonly stops: readonly CheckResult[]; readonly warnings: readonly OrderWarningKind[] }, passed: { readonly override?: OverrideInput | null | undefined; readonly overrides?: readonly OrderWarningKind[] | null | undefined }): DomainError | null {
  const { refused } = overrideOutcome(asked.stops, passed.override)
  const open = ORDER_WARNING_KINDS.filter((kind) => asked.warnings.includes(kind) && !(passed.overrides ?? []).includes(kind))
  if (open.length === 0) return refused.length === 0 ? null : new OverrideNeededError(refused)
  const issues: Issue[] = open.map((kind) => ({ path: `${WARNING_ISSUE}${kind}`, ...inWords(ORDER_WARNING_WORDS[kind].en, ORDER_WARNING_WORDS[kind].it) }))
  const list = [...refused.map((stop) => stop.words), ...issues.map((issue) => issue.message)].join(' ')
  return new DomainError('conflict', `Check before you go on: ${list} Go on only if you mean it.`, [...overrideIssues(refused), ...issues], { en: `Check before you go on: ${list} Go on only if you mean it.`, it: `Controlla prima di andare avanti: ${list} Vai avanti solo se lo vuoi davvero.` })
}
