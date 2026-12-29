import { bothOf, said } from '../../core/errors'
import type { Permission } from '../../core/permissions'
import type { BothWords, StandsOn } from '../../core/take-back'
import type { LabelCause, LabelRefusal } from '../../production/serials/rules'
import { garmentsAt } from '../../production/baskets/garments'
import type { ScanFact, ScanOperation, ScanRefusal } from '../../production/scans/rules'
import { OVERRIDE_REASON, type OverrideInput } from '../../core/overrides'
import { LABELS_OUTSIDE, openChecks, releaseChecks, type ReleaseCheck, type ReleaseCheckCode, type ReleaseFacts } from './rules'

/**
 * One basket passed and released in ONE press at the quality step (pure; API modules/production/baskets/check-once.ts). The press looks
 * first, then does: the step's report, the signed check, the garment labels, the release — all of it, or, when something the presser
 * cannot give is missing (a paper, a label, the second person a rule asks for), the report and the signed check only: the check is kept
 * and the basket waits for its release. `releaseWaits` says what it waits for and who can clear it.
 *
 * The quick undo (`quietUndoRefusal`, `quietUndoStops`): the releaser's own release, before the next step is reported, with no reason and no entry in the
 * safety register — a slip of the finger is no corrective action. Later, or for another person's release, the office takes it back with
 * a reason (quality/release reversal), as before.
 */

/** What the release of a checked basket waits for. */
export interface ReleaseWait {
  readonly code: ReleaseCheckCode | 'COMPLIANCE'
  readonly message: string
  readonly fix: string
}

/** What a wait says and what to do about it, in Italian, where it is known. */
export function waitInItalian(wait: Pick<ReleaseWait, 'message' | 'fix'>): { readonly messageIt?: string; readonly fixIt?: string } {
  const messageIt = bothOf(wait.message)?.it
  const fixIt = bothOf(wait.fix)?.it
  return { ...(messageIt ? { messageIt } : {}), ...(fixIt ? { fixIt } : {}) }
}

/** The right of the person who can clear it: the paper's keeper, or whoever may release. */
const CLEARED_BY: Readonly<Partial<Record<ReleaseWait['code'], Permission>>> = Object.freeze({
  DOCUMENTS: 'compliance.declarations.manage' satisfies Permission,
  CERTIFICATE: 'compliance.certificates.manage' satisfies Permission,
  COMPLIANCE: 'compliance.certificates.manage' satisfies Permission,
  LOTS: 'quality.lots.release' satisfies Permission,
})
const RELEASE: Permission = 'quality.garments.release' satisfies Permission
export const clearedBy = (code: ReleaseWait['code']): Permission => CLEARED_BY[code] ?? RELEASE

export const isPaperWait = (code: ReleaseWait['code']): boolean => code === 'DOCUMENTS' || code === 'CERTIFICATE' || code === 'COMPLIANCE'

/**
 * The open checks as what the release waits for. The labels and serials are not among them: the press prints what is missing (a label that
 * could not be printed is named by its own refusal). The maker's own check stops the press itself, before the signature.
 */
export const releaseWaits = (checks: readonly ReleaseCheck[]): ReleaseWait[] =>
  openChecks(checks)
    .filter((check) => check.code !== 'LABELS' && check.code !== 'SERIALS' && !check.saidByLabel)
    .map((check) => ({ code: check.code, message: check.message, fix: check.fix ?? '' }))

/**
 * What the release would wait for if the check were signed now, said BEFORE anybody signs: the same rules over the same facts, with the check
 * as it will stand (passed, of these garments). Who releases it is not among them: the second person a rule asks for is said by its own
 * words, and a maker's press is refused before the signature.
 */
export const releaseWaitsAhead = (facts: ReleaseFacts, garments: number): ReleaseWait[] =>
  releaseWaits(releaseChecks({ ...facts, quantity: garments, inspection: { label: 'The final check', status: 'PASSED', lotSize: garments, releasedFrom: 0 } })).filter((wait) => wait.code !== 'MAKER' && wait.code !== 'SECOND_PERSON')

/**
 * A garment label that cannot be printed is no dead end: whoever may release the basket says why it goes without one (LABELS_OUTSIDE, the
 * same code as on the check's own page), and the record keeps the words. The label of a garment traced by its own serial stays a stop: the
 * label is what carries the number.
 */
export const LABEL_WAITS = ['NO_TEMPLATE', 'NO_PRINTER', 'PRINTER_TOO_SMALL', 'NO_MEASURES', 'MEASURES_TO_CHECK', 'NO_PERSON_MEASURES', 'PERSON_NO_POINT', 'PERSON_TO_CHECK', 'PERSON_CHANGED', 'NO_LANGUAGE', 'NO_ROOM', 'NO_FIBRES', 'RETIRED', 'CERTIFICATE', 'RULE', 'NOT_PRINTABLE'] as const
/**
 * Why there is no label: the order was started with a revision that names none; there is no label printer, or its labels are smaller; the
 * size says no body measures, or the usual ones that nobody looked at; the garment is made to measure, and those measures are missing, not
 * confirmed, or not the same as when the person was measured again; a language of the buyer is not on it; its words do not fit; a textile part has no fibres; it was retired; its certificate does not hold the garment; a rule of the label print refuses it; or something else on it.
 */
export type LabelWait = (typeof LABEL_WAITS)[number]
const BY_CAUSE: Readonly<Record<LabelCause, LabelWait>> = Object.freeze({ PRINTER: 'PRINTER_TOO_SMALL', MEASURES: 'NO_MEASURES', TO_CHECK: 'MEASURES_TO_CHECK', PERSON: 'NO_PERSON_MEASURES', PERSON_NO_POINT: 'PERSON_NO_POINT', PERSON_TO_CHECK: 'PERSON_TO_CHECK', PERSON_CHANGED: 'PERSON_CHANGED', LANGUAGE: 'NO_LANGUAGE', ROOM: 'NO_ROOM', FIBRES: 'NO_FIBRES', RULE: 'RULE' })
export function labelWaitOf(refusal: Pick<LabelRefusal, 'code' | 'why'>, named: boolean): LabelWait {
  if (refusal.code === 'CERTIFICATE') return 'CERTIFICATE'
  if (!named) return 'NO_TEMPLATE'
  if (refusal.why) return BY_CAUSE[refusal.why.cause]
  return refusal.code === 'NO_PRINTER' ? 'NO_PRINTER' : refusal.code === 'PRINTER_TOO_SMALL' ? 'PRINTER_TOO_SMALL' : refusal.code === 'TEMPLATE_NOT_ACTIVE' ? 'RETIRED' : 'NOT_PRINTABLE'
}

/**
 * A garment may be released before it has this label: there is no label or no printer for it yet, or the office still writes something on
 * it. Never for what the law or a certificate says of the garment itself, and never for a reason nobody has a name for.
 */
const MAY_WAIT: ReadonlySet<LabelWait> = new Set<LabelWait>(['NO_TEMPLATE', 'NO_PRINTER', 'PRINTER_TOO_SMALL', 'NO_MEASURES', 'MEASURES_TO_CHECK', 'NO_PERSON_MEASURES', 'PERSON_NO_POINT', 'PERSON_TO_CHECK', 'PERSON_CHANGED', 'NO_LANGUAGE', 'NO_ROOM', 'NO_FIBRES', 'RETIRED'])
export const labelMayWait = (label: LabelWait): boolean => MAY_WAIT.has(label)

/** The override code a wait is passed with, by how the style traces its garments and why it has no label; null: no reason passes it. */
export const waitPassedBy = (code: ReleaseWait['code'], tracking: 'BATCH' | 'SERIAL', label: LabelWait | null | undefined): string | null =>
  code === 'LABELS' && tracking === 'BATCH' && label != null && labelMayWait(label) ? LABELS_OUTSIDE : null

/** The press says why its garments go without a label printed here, and a reason passes that. */
export const goesWithoutLabel = (tracking: 'BATCH' | 'SERIAL', label: LabelWait, override: OverrideInput | null | undefined): boolean =>
  waitPassedBy('LABELS', tracking, label) !== null && Boolean(override?.codes.includes(LABELS_OUTSIDE)) && override!.reason.trim().length >= OVERRIDE_REASON.min

/** The words one tap gives for it (or a person's own). The record keeps the English ones; a screen shows them in its reader's language. */
export const LABEL_REASONS: readonly { readonly code: string; readonly words: { readonly en: string; readonly it: string; readonly ur: string } }[] = Object.freeze([
  { code: 'ON_IT', words: { en: 'The label is on the garment already.', it: "L'etichetta è già sul capo.", ur: 'لیبل پہلے ہی کپڑے پر ہے۔' } },
  { code: 'BEFORE_IT_LEAVES', words: { en: 'The label goes on before it leaves.', it: "L'etichetta si mette prima della partenza.", ur: 'لیبل روانگی سے پہلے لگے گا۔' } },
])
/** The words one tap gives for a label that prints without the fibres nobody knows (or a person's own). */
export const FIBRE_REASONS: typeof LABEL_REASONS = Object.freeze([
  { code: 'ON_ANOTHER', words: { en: 'The fibres are on another label.', it: 'Le fibre sono su un’altra etichetta.', ur: 'ریشے دوسرے لیبل پر لکھے ہیں۔' } },
  { code: 'NOT_TEXTILE', words: { en: 'That part is not textile.', it: 'Quella parte non è tessile.', ur: 'وہ حصہ کپڑے کا نہیں ہے۔' } },
])
/** A reason in the reader's language: one of the fixed ones, else as it was written. */
export function labelReasonWords(reason: string, language: string | null | undefined): string {
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  return LABEL_REASONS.find(({ words }) => words.en === reason)?.words[lang] ?? reason
}

/** Whether the press has labels to print for these garments (a release needs one for each). */
export const labelsMissing = (facts: ReleaseFacts, garments: number): boolean => (facts.tracking === 'SERIAL' ? facts.serials.available < garments : facts.labels.printed < facts.cell.netReleased + garments)

/**
 * The garments have no label now: whoever signs can look at none, also where the same press prints it a moment later. Its points are asked once,
 * when it is sewn in ("The label is on and good", production/serials/owed).
 */
export const labelStillToPrint = labelsMissing

const refused = (code: ScanRefusal['code'], message: string, fix: string): ScanRefusal => ({ code, message, fix, final: true })

export const notAtTheCheckRefusal = (basket: string): ScanRefusal => refused('CHECK_NOT_HERE', said(`Basket ${basket} is not at the quality check now.`, `Il cesto ${basket} ora non è al controllo qualità.`), said('Open the basket again: it shows the step it is at.', 'Riapri il cesto: ti mostra a che passo è.'))

/** Something happened to the basket between the look and the signature: what was looked at is not what would be signed. */
export const changedMeanwhileRefusal = (basket: string): ScanRefusal => refused('CHECK_NOT_HERE', said(`Basket ${basket} changed a moment ago: somebody moved it, counted it or checked it.`, `Il cesto ${basket} è cambiato un momento fa: qualcuno l’ha spostato, contato o controllato.`), said('Open the basket again: it shows what stands now.', 'Riapri il cesto: ti mostra com’è adesso.'))

/** Why the garments are checked on the check's own page and not on the basket's. */
export const PAGE_WHYS = ['PLAN', 'OPEN_CHECK', 'PASSED_CHECK', 'OLD_RELEASE', 'PART'] as const
export type PageWhy = (typeof PAGE_WHYS)[number]
const PAGE_WORDS: Readonly<Record<PageWhy, string>> = {
  PLAN: 'its garments are checked on a sampling plan',
  OPEN_CHECK: 'a check of the whole order is open',
  PASSED_CHECK: 'a check of the whole order passed, and garments of it wait for their release',
  OLD_RELEASE: 'it was released with a check of the whole order, and that release still counts its garments',
  PART: 'it holds parts, not whole garments',
}
const PAGE_WORDS_IT: typeof PAGE_WORDS = {
  PLAN: 'i suoi capi si controllano con un piano di campionamento',
  OPEN_CHECK: 'è aperto un controllo di tutto l’ordine',
  PASSED_CHECK: 'un controllo di tutto l’ordine è superato, e i suoi capi aspettano il rilascio',
  OLD_RELEASE: 'è stato rilasciato con un controllo di tutto l’ordine, e quel rilascio conta ancora i suoi capi',
  PART: 'contiene parti, non capi interi',
}
export const onItsPageRefusal = (basket: string, why: PageWhy): ScanRefusal => refused('CHECK_ON_ITS_PAGE', said(`Basket ${basket}: ${PAGE_WORDS[why]}.`, `Cesto ${basket}: ${PAGE_WORDS_IT[why]}.`), why === 'PART' ? said('Press Done: the garment is checked when it is whole.', 'Premi Fatto: il capo si controlla quando è intero.') : why === 'OLD_RELEASE' ? said('Take the old release back first (Quality check › Released in the office), then check it here.', 'Prima annulla il vecchio rilascio (in ufficio: Controllo qualità › Rilasciati › Riprendi), poi controllalo qui.') : said('Finish it on the page of the check.', 'Finiscilo sulla pagina del controllo.'))

export const pointsOpenRefusal = (basket: string, message: string, fix: string): ScanRefusal => refused('CHECK_POINTS', said(`Basket ${basket}: ${message}`, `Cesto ${basket}: ${bothOf(message)?.it ?? message}`), fix)
/** The same of a plain Done. Not final: sent again from a tablet's queue once somebody looked, it counts. */
export const lookFirstRefusal = (basket: string, message: string): ScanRefusal => ({
  ...pointsOpenRefusal(basket, message, said('Scan its ticket: look at the points it names, then press All good.', 'Leggi il suo cartellino: guarda i punti che indica, poi premi Tutto bene.')),
  final: false,
})

/**
 * The garments of ONE basket that its check signs: what the step before passed on to the quality step, and never more than its own standing
 * reports from the quality step on call good. A garment that was found bad there (scrap, or rework that is not finished) is no good garment
 * because the rest of the basket came back; back from a finished rework it is one again, and a corrected count counts as corrected.
 * `flow` is the basket's flow (production/bundles/split bundleFlow), `route` its own route. The count itself is production/baskets/garments.
 */
export function garmentsAtCheck(basket: { readonly id: string; readonly code: string }, route: readonly ScanOperation[], passStepId: string, flow: { readonly quantity: number; readonly standing: ReadonlyMap<string, ScanFact> }): number {
  return garmentsAt(basket, route, passStepId, flow)
}

/** Every garment of the basket is counted as scrap or waits in a rework: there is none to sign for. */
export const nothingToCheckRefusal = (basket: string): ScanRefusal =>
  refused('NOTHING_TO_CHECK', said(`Basket ${basket}: no garment is left to pass. Its counts say scrap, or rework that is not finished.`, `Cesto ${basket}: non resta nessun capo da passare. I conteggi dicono scarto, o rilavorazione non finita.`), said('Finish the rework, or have the count corrected if it is wrong; then check the basket.', 'Finisci la rilavorazione, o fai correggere il conteggio se è sbagliato; poi controlla il cesto.'))

export const statementRefusal = (basket: string): ScanRefusal =>
  refused('CHECK_POINTS', said(`Basket ${basket}: the records do not name everybody who worked on the garments of its order (the site records the station, or a mended basket was moved on by hand).`, `Cesto ${basket}: non si sa chi ha lavorato a tutti i capi del suo ordine (è segnata solo la postazione, o un cesto riparato è stato spostato a mano).`), said("Say 'I did not make these garments', then pass it.", 'Di’ “Non ho fatto io questi capi”, poi passalo.'))

export const releasedAlreadyRefusal = (basket: string): ScanRefusal => refused('BASKET_RELEASED', said(`Basket ${basket} is passed and released already.`, `Il cesto ${basket} è già passato e rilasciato.`), said('Nothing to do: it goes on to Packing.', 'Non devi fare niente: va all’imballo.'))

/** A basket whose release stands is not sent back: the record would say released of garments that are being changed. */
export const releasedBasketRefusal = (basket: string): ScanRefusal => refused('BASKET_RELEASED', said(`Basket ${basket} is released: its garments passed their final check.`, `Il cesto ${basket} è rilasciato: i suoi capi hanno superato il controllo finale.`), said('Take the release back first (Undo, or Quality check › Released in the office). Then send the basket back.', 'Prima annulla il rilascio (Annulla, oppure in ufficio: Controllo qualità › Rilasciati › Riprendi). Poi rimanda indietro il cesto.'))

/** A signed check that waits for its release speaks of every garment of the basket: they are not scrapped, sent to rework or split off behind it. */
export const checkSignedRefusal = (basket: string): ScanRefusal => refused('CHECK_SIGNED', said(`Basket ${basket}: its final check is signed for all its garments.`, `Cesto ${basket}: il controllo finale è firmato per tutti i suoi capi.`), said('The team leader sends the basket back first; then say what is wrong. It is checked again after that.', 'Prima il capo squadra rimanda indietro il cesto; poi di’ che cosa non va. Dopo si controlla di nuovo.'))

/** "Undo my report" of the quality step while the release of the same basket stands: the release has its own Undo, which takes both back. */
export const undoReleaseInsteadRefusal = (basket: string): ScanRefusal => refused('BASKET_RELEASED', said(`Basket ${basket} is released: its report stays while its release stands.`, `Il cesto ${basket} è rilasciato: finché lo è, il suo “Fatto” resta.`), said('Undo the release (Released today on the phone, or Quality check › Released in the office): it takes the report back too.', 'Annulla il rilascio (Rilasciati oggi sul telefono, oppure in ufficio: Controllo qualità › Rilasciati › Riprendi): annulla anche il tuo “Fatto”.'))

export interface QuietUndoFacts {
  readonly basket: string
  /** The release is the asker's own (the floor: the signed-in inspector; the office: the user). */
  readonly own: boolean
  /** Taken back already. */
  readonly reversed: boolean
}

/** Whose undo it is: only the releaser's own release, once. */
export function quietUndoRefusal(facts: QuietUndoFacts): ScanRefusal | null {
  if (facts.reversed) return refused('RELEASE_UNDO_LATE', said(`The release of basket ${facts.basket} is taken back already.`, `Il rilascio del cesto ${facts.basket} è già annullato.`), said('Nothing to do.', 'Non devi fare niente.'))
  if (!facts.own) return refused('NOT_YOURS', said(`Someone else released basket ${facts.basket}: only they undo it here.`, `Il cesto ${facts.basket} l’ha rilasciato un’altra persona: qui lo annulla solo lei.`), said('Ask quality in the office: Quality check › Released › Take back.', 'Chiedi alla qualità in ufficio: Controllo qualità › Rilasciati › Riprendi.'))
  return null
}

export interface AfterRelease {
  readonly basket: { readonly id: string; readonly code: string }
  /** A step after the quality step is reported for the basket, or a hand move took it on. */
  readonly movedOn: boolean
  /** Garments of the release are on a shipment, or went into finished goods. */
  readonly gone: boolean
}

const OFFICE_FIRST: BothWords = {
  en: 'quality takes it back in the office now, with a reason',
  it: 'ora la riprende la qualità in ufficio, con un motivo',
}

/** What stands on a release since it was made: the quick undo is over, the office's way (with its reason) stays. */
export function quietUndoStops(facts: AfterRelease): StandsOn[] {
  const { id, code } = facts.basket
  const stands = (words: BothWords): StandsOn => ({ type: 'Bundle', id, label: code, words, first: OFFICE_FIRST })
  return [
    ...(facts.movedOn ? [stands({ en: `Basket ${code} went on after its check`, it: `Il cesto ${code} è andato avanti dopo il controllo` })] : []),
    ...(facts.gone ? [stands({ en: `Garments of basket ${code} are in finished goods or on a shipment`, it: `Capi del cesto ${code} sono nei prodotti finiti o in una spedizione` })] : []),
  ]
}

/** The fixed words on the record of a quick undo. */
export const QUIET_UNDO_WORDS = 'Taken back by the person who released it, before the next step.'
