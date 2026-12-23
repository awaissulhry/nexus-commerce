import { overrideIssues, overrideOutcome, OverrideNeededError, type CheckResult, type OverrideInput } from '../../core/overrides'
import { DomainError, type Issue } from '../../core/errors'
import { PAPERS_NOT_ON_FILE } from '../../quality/release/rules'
import { ORDER_WARNING_KINDS, ORDER_WARNING_WORDS, type OrderWarningKind } from '../../sales/warnings/kinds'

/**
 * What is asked at the door the goods leave by: ONE answer for all of it, whichever door ("It left", "Pack…", "Send on", "Send pieces",
 * the customer who fetches). The most important first:
 *
 *   the papers of the law     a stop where the law holds, elsewhere a reason
 *   GARMENT_LABELS_OWED       garments that have no label yet, or one that nobody looked at: put it right, or a reason
 *   BOX_LABEL_AGAIN           a box whose printed label is not true any more (its address changed): print it, or a reason
 *   the others of the door    who fetched them, the customer's answer that is still to come, the bag and the tag
 *   the warnings of the order a payment, a price (sales/warnings/kinds): one press passes them
 *
 * A stop is passed by the override kit, a warning by its own list; the refusal names both kinds at once, so a page asks once. Pure.
 */
export const GARMENT_LABELS_OWED = 'GARMENT_LABELS_OWED'
export const BOX_LABEL_AGAIN = 'BOX_LABEL_AGAIN'

const FIRST: readonly string[] = [PAPERS_NOT_ON_FILE, GARMENT_LABELS_OWED, BOX_LABEL_AGAIN]
const place = (code: string): number => (FIRST.includes(code) ? FIRST.indexOf(code) : FIRST.length)
/** The stops in the order a person reads them; those with no place of their own stay as they came. */
export const inDoorOrder = <T extends { readonly code: string }>(stops: readonly T[]): T[] => [...stops].sort((a, b) => place(a.code) - place(b.code))

const check = (code: string, said: { readonly en: string; readonly it: string }): CheckResult => ({ code, words: said.en, said, overridable: true })

/** Garments that leave and have no label yet, or one that nobody looked at (production/serials/owed: one question for both). Null: every label is on and good. */
export function labelsOwedCheck(owed: number, toLook = 0): CheckResult | null {
  if (owed <= 0 && toLook <= 0) return null
  const none = owed === 1 ? { en: '1 garment has no label yet.', it: '1 capo non ha ancora l’etichetta.' } : { en: `${owed} garments have no label yet.`, it: `${owed} capi non hanno ancora l’etichetta.` }
  const open = toLook === 1 ? { en: 'Nobody has looked at the label of 1 garment yet.', it: 'Nessuno ha ancora guardato l’etichetta di 1 capo.' } : { en: `Nobody has looked at the labels of ${toLook} garments yet.`, it: `Nessuno ha ancora guardato le etichette di ${toLook} capi.` }
  const said = [...(owed > 0 ? [none] : []), ...(toLook > 0 ? [open] : [])]
  return check(GARMENT_LABELS_OWED, { en: said.map((one) => one.en).join(' '), it: said.map((one) => one.it).join(' ') })
}

/** Boxes whose label was printed and is not true any more. A box nobody printed a label for is not asked about. */
export function boxLabelsCheck(boxes: readonly { readonly seq: number; readonly printedBefore: boolean }[]): CheckResult | null {
  const again = boxes.filter((box) => box.printedBefore).map((box) => box.seq).sort((a, b) => a - b)
  if (again.length === 0) return null
  const numbers = again.join(', ')
  return check(
    BOX_LABEL_AGAIN,
    again.length === 1
      ? { en: `The label of box ${numbers} must be printed again: what it says is not true any more.`, it: `L’etichetta della scatola ${numbers} va stampata di nuovo: quello che dice non è più vero.` }
      : { en: `The labels of boxes ${numbers} must be printed again: what they say is not true any more.`, it: `Le etichette delle scatole ${numbers} vanno stampate di nuovo: quello che dicono non è più vero.` },
  )
}

/** The path of a warning in the refusal (apps/factory-api platform/audit/passed-warnings says the same one). */
export const WARNING_ISSUE = 'warning/'

/** What the door still asks, after what the person passed: null when nothing is left. Stops and warnings stand in one refusal. */
export function doorRefusal(asked: { readonly stops: readonly CheckResult[]; readonly warnings: readonly OrderWarningKind[] }, passed: { readonly override?: OverrideInput | null | undefined; readonly overrides?: readonly OrderWarningKind[] | null | undefined }): DomainError | null {
  const { refused } = overrideOutcome(asked.stops, passed.override)
  const open = ORDER_WARNING_KINDS.filter((kind) => asked.warnings.includes(kind) && !(passed.overrides ?? []).includes(kind))
  if (open.length === 0) return refused.length === 0 ? null : new OverrideNeededError(refused)
  const issues: Issue[] = open.map((kind) => ({ path: `${WARNING_ISSUE}${kind}`, message: ORDER_WARNING_WORDS[kind].en }))
  const list = [...refused.map((stop) => stop.words), ...issues.map((issue) => issue.message)].join(' ')
  return new DomainError('conflict', `Check before you go on: ${list} Go on only if you mean it.`, [...overrideIssues(refused), ...issues])
}
