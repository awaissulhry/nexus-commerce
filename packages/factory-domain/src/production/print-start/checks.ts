import type { Issue } from '../../core/errors'
import type { Words } from '../../sales/portal-ordering/rules'
import { LABEL_NUMBER_PATH, LABEL_ROOM_PATH, type ReleaseCheckCode, type ReleaseChecklist } from '../work-orders/release'
import { NO_STEPS_PATH, passableCodeOf, RELEASE_OVERRIDE_CODES, type ReleaseOverrideCode, type ReleaseOverrideRights } from '../work-orders/release-overrides'
import { sizeShown } from '../../product/sizes/shown'

/**
 * "Print and start the work" runs today's release checks first (owb- order workflow, S3 ss2 step 2.1; settle L1, plan.md § 5 A + H,
 * the Owner's yes 2026-11-28). Every work order of the order is checked; every problem is listed in words at once. Law, money,
 * structure and holds REFUSE (most are enforced by the database's work order guard too); only a material shortage and a credit
 * WARN let it go on (a shortage with a reason: today's materialOverride). Pure: apps/factory-api modules/production/print-start
 * reads each work order's checklist (today's checklistOf) and the credit and gate answers, and calls these.
 *
 *   STRUCTURE  REVISION, LABEL_TEMPLATE, WORK_CENTRES, BOM, CELLS, BATCH_NUMBER,  the product or the set-up is not ready
 *              WORK_ORDERS (the print cannot make its work orders)
 *   LAW        CERTIFICATE, the compliance gate                                   a law requirement (PPE certificate, a gate)
 *   MONEY      a credit HOLD                                                      the customer's credit (owr-s2-f15dep: never the deposit)
 *   HOLD       HOLDS                                                              a quality hold, a work order on hold (pick B)
 *   WARN       MATERIAL, a credit WARN, the release's passable stops              go on (MATERIAL with its reason; the passable stops
 *              (BOM_GAP, SIZE_RANGE, RELEASE_SCOPE, MEASUREMENTS)                 with the override kit's reason)
 *   STRUCTURE  BASKETS (owr-ov-b1, BLOCKS B27): more baskets than one print makes, said before the press
 *   WARN or    PRODUCT_RELEASE (owr-ov-b3, BLOCKS B9): a stop of the product's own release of a DRAFT revision the print releases
 *   STRUCTURE  first ("Release revision N and start") — WARN under its own code when the person may pass it ("Release as is",
 *              product.release.override), else STRUCTURE
 *   STRUCTURE  LABEL_NUMBER — each garment carries its own serial number and the product has no label to print it on: without the label no
 *              piece could ever be released, so the work does not start; the window makes the label in one press
 *   STRUCTURE  LABEL_ROOM — the label is too narrow for the number of these garments: it could never print, so the work does not start with it
 *   WARN       SIZES_TO_FOLLOW (owr-s2-ov2b, BLOCKS A11, A13): "Line N: N pieces still follow" — its KNOWN sizes print now, the rest
 *              take a later work order when their sizes come; no reason asked (never in `overrideCodes`); the print's audit keeps it
 *   STRUCTURE  vid PR-17 — why the print cannot make a work order, each cause its own code (before: ONE WORK_ORDERS, which the window
 *              said as "a making site or a number series is missing" whatever the cause): MAKING_SITE (lines with no site where the
 *              company has several plants), WORK_ORDER_SERIES (no active work order number series), SAME_SIZE_TWICE (two lines of one
 *              style, colour and size: one cell per colour and size), and WORK_ORDERS for any other refusal, in its own words (`cause`).
 *              A size out of the style's range is no refusal: the print makes the cell and its release warns SIZE_RANGE (B14).
 *              FR-2 (R2 #16): the two rare causes have their own codes too, picked by the refusal's path (never by its English):
 *              MAKING_SITE_INACTIVE (the lines' making site is not an active plant: `body/siteId`) and REVISION_OBSOLETE (the lines are
 *              ordered to a revision that is OBSOLETE now: `body/styleRevisionId`). WORK_ORDERS stays the last fallback.
 *
 * owr-print-override and owr-ov-b1 (the Owner, 2026-12-04: "in manufacturing, everything should be able to be overridden"): a problem
 * of a BLOCKED release check that this person may pass with a reason (work-orders/release-overrides: a cell line the BOM does not cover,
 * a size out of the range, a cell outside the revision's released scope with product.bom.release, a made-to-measure unit without its
 * measurements) is listed under its own code as a WARN; the press sends `override: { reason, codes }` (`overrideCodes`) and each release
 * passes them with it. A body measurement page never reaches the floor: nothing here prints one.
 */

export const CHECK_CLASSES = ['STRUCTURE', 'LAW', 'MONEY', 'HOLD', 'WARN'] as const
export type CheckClass = (typeof CHECK_CLASSES)[number]

/**
 * The print's own checks beside today's release checks: the compliance gate, the customer's credit, (owr-s3-27) WORK_ORDERS — a work
 * order the print makes cannot be made, in the press's own words (vid PR-17: its known causes each their own code — MAKING_SITE,
 * WORK_ORDER_SERIES, SAME_SIZE_TWICE) — and (owr-ov-b1, BLOCKS B27) BASKETS: more baskets than one print makes (the press refused it,
 * the preview never said it).
 */
export const PRINT_EXTRA_CHECKS = ['COMPLIANCE_GATE', 'CREDIT_HOLD', 'CREDIT_WARN', 'WORK_ORDERS', 'BASKETS', 'PRODUCT_RELEASE', 'FIRST_YES_WAITS', 'SIZES_TO_FOLLOW' /* owr-s2-ov2b */, 'MAKING_SITE', 'WORK_ORDER_SERIES', 'SAME_SIZE_TWICE' /* vid PR-17 */, 'SEVERAL_TO_MEASURE', 'SEVERAL_SHEETS', 'CERTIFICATE_LATER', 'SHEET_KEPT_BACK', 'MAKING_SITE_INACTIVE', 'REVISION_OBSOLETE' /* FR-2 */, 'WAY_NO_PLACE', 'WAY_TWICE', 'WAY_LAST_STAYS', 'WAY_AT_CUTTING', 'REST_WITHOUT_YES', 'CERTIFICATE_CHECK', 'NO_START_SIZE', 'MEASURES_NOT_COMPARED', 'NO_MEASURE_COMPARED', 'PRICE_YES_WAITS', 'PRICE_YES_NO', 'CUSTOMER_ASKS', 'DESIGN_WAITS', 'DESIGN_BEFORE', 'LEATHER_NOT_FOLLOWED', 'MADE_FOR', 'DRAWING_NOT_PRINTED', 'PAGE_BEFORE', 'NO_PAGE', 'DESIGN_NO', 'PROTECTION_NOT_SAID'] as const
export type PrintExtraCheck = (typeof PRINT_EXTRA_CHECKS)[number]

/** The garments carry a serial number each, and the product has no label to print it on: "Make the standard label" in the same window. */
export const LABEL_NUMBER = 'LABEL_NUMBER'

/** The product's label can never print the number of these garments (work-orders/release LABEL_ROOM_PATH). */
export const LABEL_ROOM = 'LABEL_ROOM'

export type PrintCheckCode = ReleaseCheckCode | PrintExtraCheck | ReleaseOverrideCode | typeof LABEL_NUMBER | typeof LABEL_ROOM

export const CHECK_CLASS: Readonly<Record<PrintCheckCode, CheckClass>> = Object.freeze({
  REVISION: 'STRUCTURE',
  LABEL_TEMPLATE: 'STRUCTURE',
  LABEL_NUMBER: 'STRUCTURE',
  LABEL_ROOM: 'STRUCTURE',
  WORK_CENTRES: 'STRUCTURE',
  BOM: 'STRUCTURE',
  CELLS: 'STRUCTURE',
  BATCH_NUMBER: 'STRUCTURE',
  CERTIFICATE: 'LAW',
  COMPLIANCE_GATE: 'LAW',
  PROTECTION_NOT_SAID: 'LAW', // nobody said yet if the product protects its rider: one press answers it
  CREDIT_HOLD: 'MONEY',
  HOLDS: 'HOLD',
  MATERIAL: 'WARN',
  CREDIT_WARN: 'WARN',
  WORK_ORDERS: 'STRUCTURE',
  BASKETS: 'STRUCTURE',
  PRODUCT_RELEASE: 'STRUCTURE', // owr-ov-b3 (B9): WARN when the extra names the product's own code it may pass (`override`)
  SIZES_TO_FOLLOW: 'WARN', // owr-s2-ov2b (BLOCKS A11, A13): its known sizes print, the rest follow
  CERTIFICATE_LATER: 'WARN', // a line that waits for its sizes: its product has no certificate either, and that takes days
  SHEET_KEPT_BACK: 'WARN', // who presses may not read measures: the sheet does not print, and the window says so
  // What of a line's own way the floor cannot do (baskets/own-way): the baskets are made, and go it as far as they can.
  WAY_NO_PLACE: 'WARN',
  WAY_TWICE: 'WARN',
  WAY_LAST_STAYS: 'WARN',
  WAY_AT_CUTTING: 'WARN',
  // The price came after the Confirm and a second person has not said yes to it: whoever starts the work writes why.
  PRICE_YES_WAITS: 'WARN',
  PRICE_YES_NO: 'WARN',
  // A wish of the customer that nobody settled (./customer-asks): the work would start on what they no longer want.
  CUSTOMER_ASKS: 'WARN',
  // vid PR-17: why a work order the print makes cannot be made, each cause its own code (WORK_ORDERS: any other, in its own words).
  MAKING_SITE: 'STRUCTURE',
  WORK_ORDER_SERIES: 'STRUCTURE',
  SAME_SIZE_TWICE: 'STRUCTURE',
  SEVERAL_TO_MEASURE: 'STRUCTURE',
  SEVERAL_SHEETS: 'STRUCTURE',
  // FR-2 (R2 #16): the two rare causes, each its own code (before: WORK_ORDERS with the create's English inside the Italian words).
  MAKING_SITE_INACTIVE: 'STRUCTURE',
  REVISION_OBSOLETE: 'STRUCTURE',
  // owr-ov-b1: the release's stops passed with a reason (work-orders/release-overrides).
  BOM_GAP: 'WARN',
  SIZE_RANGE: 'WARN',
  RELEASE_SCOPE: 'WARN',
  MEASUREMENTS: 'WARN',
  NO_LABEL: 'WARN', // owr-ov-b2 (BLOCKS B10)
  REVISION_DRAFT: 'WARN', // owr-ov-b3 (BLOCKS B9)
  OLD_VERSION: 'WARN',
  // What the whole order asks before its series starts: the yes to its first piece, and a check of its certificate that is not done.
  REST_WITHOUT_YES: 'WARN',
  FIRST_YES_WAITS: 'WARN',
  CERTIFICATE_CHECK: 'WARN',
  NO_START_SIZE: 'WARN',
  MEASURES_NOT_COMPARED: 'WARN',
  NO_MEASURE_COMPARED: 'WARN',
  LABEL_RETIRED: 'WARN', // owr-ov-bmig (BLOCKS B10)
  NO_WORK_CENTRE: 'WARN', // owr-ov-bmig (BLOCKS B12)
  // What the print's window says beside its questions, asked by a press that has no window ("Make the rest", "Start the rest").
  DESIGN_WAITS: 'WARN',
  DESIGN_BEFORE: 'WARN',
  LEATHER_NOT_FOLLOWED: 'WARN',
  DESIGN_NO: 'WARN', // the customer said no to the design, or yes with a change, and nobody asked again
  DRAWING_NOT_PRINTED: 'WARN', // the approved drawing of the whole order is on no paper (its lines have no page)
  NO_PAGE: 'WARN', // the order has an approved drawing, and a product starts without a page of it
  PAGE_BEFORE: 'WARN', // a product's page is of a drawing that the customer's last yes is not about
  MADE_FOR: 'WARN',
})

/**
 * What stands before the print for whoever reads the order: what refuses it, and a wish of the customer, which passes in words only: they are
 * answered first. ONE rule for Today, the order's page and the print's window.
 */
export const stopsThePrint = (problem: { readonly code: string; readonly class: CheckClass }): boolean => problem.class !== 'WARN' || problem.code === 'CUSTOMER_ASKS'

/** One problem as the preview lists it and the refusal answers it (the Shape of build/briefs/owb-ss2.md). */
export interface PrintProblem {
  readonly code: string
  readonly class: CheckClass
  /** The work order it is about (null: the order's, e.g. the customer's credit). */
  readonly workOrderNumber: string | null
  /** The product it is about, so a person knows which one to open; absent: the whole order's, or a line's (its `params`). */
  readonly product?: ProblemProduct | undefined
  readonly words: string
  /**
   * owr-gh-s2-print-words (glitch hunt T8): the numbers of the words, so a window says them in its own language by the code (the
   * words stay the API's English). SIZES_TO_FOLLOW: `line`, `count`; BASKETS: `count`, `max`. Absent: the code alone says it.
   * vid PR-17: and the names in them — SIZE_RANGE: `line`, `size`, `range` (the style's sizes, ", " between; "" none yet);
   * MAKING_SITE: `style`; SAME_SIZE_TWICE: `style`, `lines` ("2, 3"), `size`; WORK_ORDERS: `style`, `cause` (the API's own words).
   * FR-2: MAKING_SITE_INACTIVE: `style`; REVISION_OBSOLETE: `style`, `revision` (its number).
   * NO_LABEL, LABEL_NUMBER, LABEL_ROOM: `style`, `styleId` (the window makes that product's label, where it is missing).
   */
  readonly params?: ProblemParams | undefined
  /** The words in both languages, where the server has them: the window says these. */
  readonly said?: Words | undefined
}

export interface ProblemProduct {
  readonly id: string
  readonly code: string
  /** What it is called: the page says this one, the code is for who looks it up. */
  readonly name?: string | undefined
}

/** owr-gh-s2-print-words, vid PR-17: the numbers and names a problem's words carry. */
export type ProblemParams = Readonly<Record<string, string | number>>

/** One work order's checklist (today's checklistOf, with no override), by its number. */
export interface WorkOrderChecks {
  /** owr-s3-27: null — a work order the print WILL make (the preview's dry run): it has no number yet. */
  readonly workOrderNumber: string | null
  readonly product?: ProblemProduct | undefined
  readonly checklist: ReleaseChecklist
  /**
   * vid PR-17: the words' numbers and names of a problem of the checklist, by its path — a cell out of the style's range
   * (`cells/<id>/size`): its order line, size and the range (SIZE_RANGE's `params`). Absent: none.
   */
  readonly params?: Readonly<Record<string, ProblemParams>> | undefined
}

/** An extra problem of the print (the credit, the compliance gate), already in words. */
export interface ExtraProblem {
  readonly code: PrintExtraCheck | 'MEASUREMENTS'
  readonly workOrderNumber: string | null
  readonly product?: ProblemProduct | undefined
  readonly words: string
  /**
   * owr-ov-b3 (BLOCKS B9): a PRODUCT_RELEASE stop the person may pass — the product's own code ("Release as is", e.g. NO_STEPS): listed
   * under it as a WARN, and named in the press's override. Absent: as CHECK_CLASS says.
   */
  readonly override?: string | undefined
  /** owr-gh-s2-print-words (T8): the numbers of the words (PrintProblem `params`). */
  readonly params?: ProblemParams | undefined
  readonly said?: Words | undefined
}

export interface PrintCheckAnswer {
  readonly problems: readonly PrintProblem[]
  /** A problem that is not a warning: the print is refused (409 with the list). */
  readonly refused: boolean
  /** A material shortage: the person goes on only with a reason (today's materialOverride.reason). */
  readonly needsMaterialReason: boolean
  /**
   * owr-ov-b1: the release's passable stops listed (BOM_GAP, SIZE_RANGE, RELEASE_SCOPE, MEASUREMENTS): the press names them all in
   * `override: { reason, codes }` (the override kit), and each release passes them with it.
   */
  readonly overrideCodes: readonly string[]
}

const wordsOf = (issue: Issue): string => issue.message

/** A product without steps: nothing is missing in the factory. Of one that this press puts in use first, its own stop (NO_STEPS) says it already. */
const NO_STEPS_WORDS: Words = Object.freeze({ en: 'The product has no steps yet: nothing of it is scanned on its way through the factory.', it: 'Il prodotto non ha ancora fasi: niente viene letto lungo il suo percorso in fabbrica.' })

/**
 * Every problem of every work order (each BLOCKED check's problems, in the checks' order) and of the print, classed; refused when
 * one is not a WARN; a material shortage asks for a reason, and (owr-ov-b1) a release stop this person may pass is listed under its
 * own code (work-orders/release-overrides passableCodeOf; `rights`: product.bom.release for a cell outside the released scope).
 */
export function printProblems(checks: readonly WorkOrderChecks[], extras: readonly ExtraProblem[] = [], rights: ReleaseOverrideRights = { scope: false }): PrintCheckAnswer {
  const problems: PrintProblem[] = []
  /** Passed with the press and said by another line. */
  const saidElsewhere = new Set<string>()
  const saysNoSteps = (product: ProblemProduct | undefined) => product !== undefined && extras.some((extra) => extra.override === 'NO_STEPS' && extra.product?.id === product.id)
  for (const entry of checks) {
    for (const check of entry.checklist.checks) {
      if (check.state !== 'BLOCKED') continue
      for (const issue of check.problems) {
        const code: PrintCheckCode = passableCodeOf(check.code, issue, rights) ?? (issue.path === LABEL_NUMBER_PATH ? LABEL_NUMBER : issue.path === LABEL_ROOM_PATH ? LABEL_ROOM : check.code)
        const noSteps = issue.path === NO_STEPS_PATH
        if (noSteps && saysNoSteps(entry.product)) {
          saidElsewhere.add(code)
          continue
        }
        const params = entry.params?.[issue.path] ?? (noSteps ? { noSteps: 1 } : undefined) // vid PR-17
        const said = issue.words ?? (noSteps ? NO_STEPS_WORDS : undefined)
        problems.push({ code, class: CHECK_CLASS[code], workOrderNumber: entry.workOrderNumber, ...(entry.product ? { product: entry.product } : {}), words: wordsOf(issue), ...(params ? { params } : {}), ...(said ? { said } : {}) })
      }
    }
  }
  for (const extra of extras) problems.push({ code: extra.override ?? extra.code, class: extra.override ? 'WARN' : CHECK_CLASS[extra.code], workOrderNumber: extra.workOrderNumber, ...(extra.product ? { product: extra.product } : {}), words: extra.words, ...(extra.params ? { params: extra.params } : {}), ...(extra.said ? { said: extra.said } : {}) })
  const listed = new Set(problems.map((problem) => problem.code))
  // owr-ov-b3 (B9): the product's own codes a person may pass come after the work order's, each once.
  const productCodes = [...new Set(extras.flatMap((extra) => (extra.override ? [extra.override] : [])))]
  return {
    problems,
    refused: problems.some((problem) => problem.class !== 'WARN'),
    needsMaterialReason: listed.has('MATERIAL'),
    overrideCodes: [...new Set<string>([...RELEASE_OVERRIDE_CODES.filter((code) => listed.has(code) || saidElsewhere.has(code)), ...productCodes])],
  }
}

/** The words the print answers with when it refuses (409), before the list. */
export const PRINT_REFUSED_WORDS = Object.freeze({
  en: 'The work cannot start yet: fix every problem below first (law, money and structure stop it; a material shortage goes on with a reason).',
  it: 'Il lavoro non può ancora partire: risolvi prima ogni problema qui sotto (legge, denaro e struttura lo fermano; una mancanza di materiale va avanti con un motivo).',
})

/** The words when a material shortage was not given its reason (409). */
export const MATERIAL_REASON_WORDS = Object.freeze({
  en: 'Material is short: say why the work starts anyway (the reason is kept on the release).',
  it: 'Manca del materiale: scrivi perché il lavoro parte comunque (il motivo resta sul rilascio).',
})

// ── vid PR-17: why the print cannot make a work order, in its own words (the press's 409 and the preview; the window by the code) ──

/** MEASUREMENTS: a line made to measure, with no sheet of measures on it. */
export const noMeasuresWords = (seq: number): Words => ({ en: `Line ${seq} is made to measure, and no measures are with it yet.`, it: `La riga ${seq} è su misura e non ha ancora le misure.` })

/** Several pieces on a line that is cut to one person's measures: every one of them would get that body. */
export const severalToMeasureWords = (seq: number, pieces: number, sheet: boolean): Words => ({
  en: `Line ${seq} has ${pieces} pieces and is ${sheet ? 'cut to the sheet of measures on it' : 'made to measure'}. One line is one person: open Lines, leave 1 piece on it and add a row for the others.${sheet ? ' If they are in a normal size, take the sheet off the line.' : ''}`,
  it: `La riga ${seq} ha ${pieces} capi ed è ${sheet ? 'tagliata secondo il foglio delle misure che contiene' : 'su misura'}. Una riga è una persona: aprite Righe, lasciate 1 capo e aggiungete una riga per gli altri.${sheet ? ' Se sono in una taglia normale, togliete il foglio dalla riga.' : ''}`,
})
/** More than one sheet on the line of one person: only the newest is printed and cut. */
export const severalSheetsWords = (seq: number, sheets: number): Words => ({
  en: `Line ${seq} has ${sheets} sheets of measures, and only the newest is printed and cut. Check whose they are: leave the one of this person on the line, in one file.`,
  it: `La riga ${seq} ha ${sheets} schede misure, e si stampa e si taglia solo la più nuova. Controlla di chi sono: lascia sulla riga quella di questa persona, in un solo file.`,
})
/** Sheets that nobody could put on a line: no garment is cut to them. */
export const sheetsOnOrderWords = (count: number): Words => ({
  en: count === 1 ? 'A sheet of measures lies on the order and on no line: no garment is cut to it. Put it on the line of its person.' : `${count} sheets of measures lie on the order and on no line: no garment is cut to them. Put each on the line of its person.`,
  it: count === 1 ? 'Una scheda misure è sull’ordine e su nessuna riga: nessun capo si taglia secondo quella. Mettila sulla riga della sua persona.' : `${count} schede misure sono sull’ordine e su nessuna riga: nessun capo si taglia secondo quelle. Metti ognuna sulla riga della sua persona.`,
})

/** Nobody said yet if the product protects its rider: asked once, before its first work. */
export const protectionNotSaidWords = (product: string): Words => ({
  en: `Nobody said yet if ${product} protects the rider.`,
  it: `Nessuno ha ancora detto se ${product} protegge chi lo indossa.`,
})

/** A line that does not start yet hides nothing: what its product lacks by law takes days, so it is said now. */
export const certificateLaterWords = (product: string): Words => ({
  en: `${product} has no valid certificate yet. Its pieces cannot start without it, also when their sizes are there: a certificate takes days.`,
  it: `${product} non ha ancora un certificato valido. Senza, i suoi capi non possono partire, nemmeno quando ci sono le taglie: un certificato richiede giorni.`,
})

/** The line's sheet of measures does not print with this press: who presses may not read it. Never its file or whose it is; who may print it, by name. */
export const sheetKeptBackWords = (seq: number, who: readonly string[]): Words => ({
  en: `Line ${seq} has a sheet of measures. You may not print it. Ask ${who.length > 0 ? who.join(' or ') : 'a person who reads measures'}.`,
  it: `La riga ${seq} ha una scheda misure. Non puoi stamparla tu. Chiedi a ${who.length > 0 ? who.join(' o ') : 'chi può leggere le misure'}.`,
})

/** PRICE_YES_WAITS, PRICE_YES_NO: said without a sum, for who prints may not see one. */
export const PRICE_YES_WORDS = Object.freeze({
  WAITS: {
    code: 'PRICE_YES_WAITS',
    words: 'A second person was asked about the price of this order and has not answered yet.',
    said: { en: 'A second person was asked about the price of this order and has not answered yet.', it: 'A una seconda persona è stato chiesto del prezzo di questo ordine e non ha ancora risposto.' },
  },
  NO: {
    code: 'PRICE_YES_NO',
    words: 'A second person said no to the price of this order.',
    said: { en: 'A second person said no to the price of this order.', it: 'Una seconda persona ha detto no al prezzo di questo ordine.' },
  },
} as const)

/** MAKING_SITE: the lines of one style name no site and the company has several plants ("Make work orders…" chooses it). */
export const makingSiteWords = (style: string): string => `Choose the making site of ${style} in Make work orders… first: its lines name no site and the company has several plants.`

/** WORK_ORDER_SERIES: the company has no active WORK_ORDER number series (the create's own refusal, in the place the admin sets it). */
export const WORK_ORDER_SERIES_WORDS = 'The company has no active work order number series: an administrator sets one up in Admin › Documents & numbering.'

/** SAME_SIZE_TWICE: two lines (or more) of one style, colour and size would share a work order, which holds one cell per colour and size. */
export const sameSizeTwiceWords = (style: string, lines: readonly number[], size: string): string =>
  `Lines ${lines.join(', ')} are the same colour and size ${sizeShown(size)} of ${style}: one work order holds one cell per colour and size. Make one of them its own work order first: Make work orders… in that line's menu.`

/** FR-2 (R2 #16) MAKING_SITE_INACTIVE: the making site the lines of one style name is not an active plant ("Make work orders…" chooses another). */
export const makingSiteInactiveWords = (style: string): string => `The making site of ${style} is not an active plant: choose another one in Make work orders… first.`

/** FR-2 (R2 #16) REVISION_OBSOLETE: the lines of one style are ordered to a revision that is obsolete now; who manages the products decides. */
export const revisionObsoleteWords = (style: string, revision: number): string =>
  `The order lines of ${style} are made to version ${revision}, which is obsolete: a person who manages the products decides which version they are made to.`

/** WORK_ORDERS: any other refusal of the work order of a style, the cause in the create's own words. */
export const workOrderRefusedWords = (style: string, cause: string): string => `The work order of ${style} cannot be made: ${cause}`

/** One order line as the print groups it into one work order: its number on the order, colour and the sizes still open. */
export interface GroupLine {
  readonly seq: number
  readonly colourwayId: string
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
}

/**
 * The colour and size two lines (or more) of ONE work order would both make — a work order holds one cell per colour and size
 * (production/work-orders/cells clashProblems) — each with its lines in order, by size as the lines name them. Empty: none.
 */
export function sameSizeTwice(lines: readonly GroupLine[]): { readonly lines: readonly number[]; readonly size: string }[] {
  const owners = new Map<string, { size: string; lines: number[] }>()
  for (const line of [...lines].sort((a, b) => a.seq - b.seq)) {
    for (const entry of line.sizes) {
      if (entry.quantity <= 0) continue
      const key = `${line.colourwayId}\u0000${entry.size}`
      const found = owners.get(key) ?? { size: entry.size, lines: [] }
      if (!found.lines.includes(line.seq)) found.lines.push(line.seq)
      owners.set(key, found)
    }
  }
  return [...owners.values()].filter((entry) => entry.lines.length > 1).map((entry) => ({ lines: entry.lines, size: entry.size }))
}
// ── end vid PR-17 ──
