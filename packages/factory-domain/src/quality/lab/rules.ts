import type { LeatherFact } from '../../product/materials/rules'
import { inWords, type Issue } from '../../core/errors'
import { inBoth, type CheckResult } from '../../core/overrides'
import { isBusinessDate, type BusinessDate } from '../../core/time'
import { LEGAL_CR_VI_LIMIT } from '../../inventory/receipts/rules'
import type { Uom } from '../../product/units/units'
import { unitShort } from '../../product/units/words'
import { Dec, parseDecimal, type Decimal, type DecimalInput } from '../../tax/decimal'

/**
 * The quality step for incoming lots (B-W1-34; QHS-029, QHS-030, SCM-117, QHS-073; A1 §2.5 "Lot"; PLAN §4.7 stage
 * 09b-cr6; Owner question Q14 and design answer W3), pure. apps/factory-api's modules/quality/lab reads the facts and
 * writes through command(); the …_supply_guards trigger holds the lot's states for every login.
 *
 *   result     a chromium VI result of a lot (REACH Annex XVII entry 47: leather in contact with the skin below 3 mg/kg,
 *              tested by EN ISO 17075-1 or -2): the measured value in mg/kg, or "below the detection limit" with that
 *              limit; the verdict is COMPUTED against the lot's limit (the item's, the legal 3 or a brand's lower one),
 *              never typed: below the limit PASS, at or above it FAIL. Below a detection limit that is above the lot's
 *              limit proves nothing and is refused. A result rests on evidence: a lab report on this lot, or the
 *              supplier's report covering the article and a period that holds the lot's receipt day.
 *   rule       what counts as evidence is a setting (Q14): (a) a supplier report covering the article and the period
 *              counts (the default), or (b) a lab report for every lot. Loosening (b → a) asks for a fresh code.
 *   lot        PENDING → PASS | FAIL; a later FAIL on a PASS (new evidence) makes it FAIL and a RELEASED lot BLOCKED,
 *              with the trace of the work orders it went to; a FAIL is final (no override: the law).
 *   release    a lot in QUARANTINE, every check passed: Cr VI PASS (on evidence the rule accepts) when the lot needs the
 *              test, the certificate and the supplier's document of a certified PPE component, no hold of the receiver
 *              still open, a POSTED receipt (never a lot of a reversed one); by a person with the quality role who did
 *              not receive the lot, who types the lot's code. Always a person (W3 (A)): never automatic.
 *   reject     final (back to the supplier or scrapped), from QUARANTINE or BLOCKED, with the reason and the typed code.
 *   block      a RELEASED lot held after a later finding, with the reason; unblock = release it again (same checks).
 */

// ---- tests, methods, units -------------------------------------------------------------------------------------------------

/** The tests W1 records (QHS-029): chromium VI. Tear strength, rub fastness, abrasion and others come with W2b. */
export const LAB_TESTS = ['CR_VI'] as const
export type LabTest = (typeof LAB_TESTS)[number]

/** The methods of EN ISO 17075 (the standard REACH Annex XVII entry 47 names): colorimetric (-1) or chromatographic (-2). */
export const CR_VI_METHODS = ['EN ISO 17075-1', 'EN ISO 17075-2'] as const
export type CrViMethod = (typeof CR_VI_METHODS)[number]

/** Chromium VI is reported in mg/kg of the dry leather. */
export const CR_VI_UNIT = 'mg/kg'

/** Decimal(8,3) in the database: three decimals, below 100 000. */
export const CR_VI_SCALE = 3
const CR_VI_MAX = new Dec('99999.999')

export const LAB_LAW = 'REACH Annex XVII entry 47'
const LAB_LAW_IT = 'REACH allegato XVII voce 47'

/** What a Cr VI result rests on (the Lot's crViEvidence; setting Q14). */
export const CR_VI_EVIDENCE = ['LOT_REPORT', 'SUPPLIER_REPORT'] as const
export type CrViEvidence = (typeof CR_VI_EVIDENCE)[number]

export const EVIDENCE_WORDS: Readonly<Record<CrViEvidence, string>> = Object.freeze({
  LOT_REPORT: 'a lab report on this lot',
  SUPPLIER_REPORT: "the supplier's report covering the article and the period",
})
const EVIDENCE_WORDS_IT: Readonly<Record<CrViEvidence, string>> = {
  LOT_REPORT: 'un rapporto di laboratorio su questo lotto',
  SUPPLIER_REPORT: 'il rapporto del fornitore che copre l’articolo e il periodo',
}

// ---- the evidence rule (Q14) ----------------------------------------------------------------------------------------------

/** Q14: (a) a supplier report that covers the article and the period counts; (b) a lab report for every lot. */
export const EVIDENCE_RULES = ['SUPPLIER_REPORT_ACCEPTED', 'LOT_REPORT_REQUIRED'] as const
export type EvidenceRule = (typeof EVIDENCE_RULES)[number]

/** The Owner's default (Q14 (a), plan R-14): received lots and opening stock leave the hold on a supplier report. */
export const DEFAULT_EVIDENCE_RULE: EvidenceRule = 'SUPPLIER_REPORT_ACCEPTED'

export const EVIDENCE_RULE_WORDS: Readonly<Record<EvidenceRule, string>> = Object.freeze({
  SUPPLIER_REPORT_ACCEPTED: 'A supplier report that covers the article and the period counts as chromium VI evidence, as does a lab report on the lot.',
  LOT_REPORT_REQUIRED: 'Only a lab report on the lot itself counts as chromium VI evidence.',
})

/** The evidence a rule accepts. */
export function evidenceAccepted(rule: EvidenceRule, evidence: CrViEvidence): boolean {
  return evidence === 'LOT_REPORT' || rule === 'SUPPLIER_REPORT_ACCEPTED'
}

/** A change that accepts more evidence than before (asks for a fresh code and a reason). */
export function isLoosening(from: EvidenceRule, to: EvidenceRule): boolean {
  return from === 'LOT_REPORT_REQUIRED' && to === 'SUPPLIER_REPORT_ACCEPTED'
}

/** Where the rule in force comes from: the company's own row, the tenant-wide one, or the default. */
export const SETTING_SOURCES = ['COMPANY', 'TENANT', 'DEFAULT'] as const
export type SettingSource = (typeof SETTING_SOURCES)[number]

export interface StoredRule {
  readonly companyId: string | null
  readonly rule: EvidenceRule
}

/** The rule in force for a company: its own, else the tenant's, else the default (as the sales and costing settings). */
export function ruleInForce(companyId: string | null, rows: readonly StoredRule[]): { readonly rule: EvidenceRule; readonly source: SettingSource } {
  const own = companyId === null ? undefined : rows.find((row) => row.companyId === companyId)
  if (own) return { rule: own.rule, source: 'COMPANY' }
  const tenant = rows.find((row) => row.companyId === null)
  if (tenant) return { rule: tenant.rule, source: 'TENANT' }
  return { rule: DEFAULT_EVIDENCE_RULE, source: 'DEFAULT' }
}

// ---- a result and its verdict ---------------------------------------------------------------------------------------------

export const LAB_LIMITS = Object.freeze({ text: 200, note: 500 })

export interface CrViResultInput {
  readonly method: string
  /** The measured content, mg/kg, at most three decimals. Exactly one of this and belowDetectionLimit. */
  readonly valueMgKg?: string | null | undefined
  /** "Not detected": below the lab's detection limit (given). */
  readonly belowDetectionLimit?: boolean | undefined
  readonly detectionLimitMgKg?: string | null | undefined
  /** The laboratory, as on its report. */
  readonly lab: string
  readonly reportNumber?: string | null | undefined
  readonly testedOn: string
  readonly evidence: CrViEvidence
  /** A supplier report: the article it covers and its period (both days included). */
  readonly article?: string | null | undefined
  readonly periodFrom?: string | null | undefined
  readonly periodTo?: string | null | undefined
  readonly note?: string | null | undefined
}

export type Verdict = 'PASS' | 'FAIL'

export interface CrViVerdict {
  readonly verdict: Verdict
  readonly belowDetectionLimit: boolean
  /** The measured value, three decimals; null below the detection limit. */
  readonly valueMgKg: string | null
  readonly detectionLimitMgKg: string | null
  readonly limitMgKg: string
  /** "PASS: 1.2 mg/kg is below the limit of 3 mg/kg." */
  readonly words: string
}

const fixed = (value: Decimal): string => value.toFixed(CR_VI_SCALE)
const shown = (value: DecimalInput): string => new Dec(value).toString()

function mgKgProblem(value: unknown, path: string, positive: boolean): { value: Decimal | null; problem: Issue | null } {
  const parsed = typeof value === 'string' ? parseDecimal(value.trim()) : null
  if (parsed === null || parsed.isNegative() || (positive && parsed.isZero()) || parsed.greaterThan(CR_VI_MAX) || parsed.decimalPlaces() > CR_VI_SCALE) {
    return { value: null, problem: { path, ...inWords(`Expected mg/kg ${positive ? 'above' : 'from'} 0, with at most ${CR_VI_SCALE} decimals.`, `Scrivi i mg/kg: ${positive ? 'più di' : 'da'} 0, con al massimo ${CR_VI_SCALE} decimali.`) } }
  }
  return { value: parsed, problem: null }
}

/**
 * The verdict against the lot's limit (REACH Annex XVII entry 47: "equal to or greater than 3 mg/kg" is prohibited):
 * a value below the limit is a PASS, at or above it a FAIL. "Below the detection limit" is a PASS only when that
 * detection limit is at or below the lot's limit; above it, the result shows nothing about the limit and is refused.
 */
export function crViVerdict(
  input: Pick<CrViResultInput, 'valueMgKg' | 'belowDetectionLimit' | 'detectionLimitMgKg'>,
  limitMgKg: DecimalInput,
): { readonly verdict: CrViVerdict; readonly problems: readonly [] } | { readonly verdict: null; readonly problems: readonly Issue[] } {
  const limit = new Dec(limitMgKg)
  const measured = input.valueMgKg !== undefined && input.valueMgKg !== null && input.valueMgKg !== ''
  if (input.belowDetectionLimit === true) {
    if (measured) return { verdict: null, problems: [{ path: 'valueMgKg', ...inWords('Give the measured value or "below the detection limit", not both.', 'Scrivi il valore misurato oppure "sotto il limite di rilevazione", non tutti e due.') }] }
    const lod = mgKgProblem(input.detectionLimitMgKg, 'detectionLimitMgKg', true)
    if (lod.problem) return { verdict: null, problems: [lod.problem] }
    if (lod.value!.greaterThan(limit)) {
      return {
        verdict: null,
        problems: [
          {
            path: 'detectionLimitMgKg',
            ...inWords(`Below a detection limit of ${shown(lod.value!)} mg/kg does not show the lot is below its limit of ${shown(limit)} mg/kg: the lab needs a method whose detection limit is at most the limit (EN ISO 17075-2).`, `Un limite di rilevazione di ${shown(lod.value!)} mg/kg non dimostra che il lotto è sotto il suo limite di ${shown(limit)} mg/kg: al laboratorio serve un metodo più fine (EN ISO 17075-2).`),
          },
        ],
      }
    }
    return {
      verdict: {
        verdict: 'PASS',
        belowDetectionLimit: true,
        valueMgKg: null,
        detectionLimitMgKg: fixed(lod.value!),
        limitMgKg: fixed(limit),
        words: `PASS: not detected, below the detection limit of ${shown(lod.value!)} mg/kg, so below the limit of ${shown(limit)} mg/kg.`,
      },
      problems: [],
    }
  }
  if (input.detectionLimitMgKg !== undefined && input.detectionLimitMgKg !== null && input.detectionLimitMgKg !== '') {
    return { verdict: null, problems: [{ path: 'detectionLimitMgKg', ...inWords('A detection limit goes with "below the detection limit" only.', 'Il limite di rilevazione va solo con "sotto il limite di rilevazione".') }] }
  }
  if (!measured) return { verdict: null, problems: [{ path: 'valueMgKg', ...inWords('Give the measured value in mg/kg, or "below the detection limit" with that limit.', 'Scrivi il valore misurato in mg/kg, oppure "sotto il limite di rilevazione" con quel limite.') }] }
  const value = mgKgProblem(input.valueMgKg, 'valueMgKg', false)
  if (value.problem) return { verdict: null, problems: [value.problem] }
  const pass = value.value!.lessThan(limit)
  return {
    verdict: {
      verdict: pass ? 'PASS' : 'FAIL',
      belowDetectionLimit: false,
      valueMgKg: fixed(value.value!),
      detectionLimitMgKg: null,
      limitMgKg: fixed(limit),
      words: pass
        ? `PASS: ${shown(value.value!)} mg/kg is below the limit of ${shown(limit)} mg/kg.`
        : `FAIL: ${shown(value.value!)} mg/kg is at or above the limit of ${shown(limit)} mg/kg: this lot cannot be used (${LAB_LAW}).`,
    },
    problems: [],
  }
}

const text = (value: string | null | undefined): string => (value ?? '').trim()

/**
 * Everything wrong with a result before it reaches the lot, every problem at once (paths relative to the body): the
 * method, the value, the lab, the test day (not after today), the evidence and what the rule in force accepts, and a
 * supplier report's article and period (which must hold the lot's receipt day).
 */
export function resultProblems(
  input: CrViResultInput,
  facts: { readonly limitMgKg: DecimalInput; readonly rule: EvidenceRule; readonly lotCode: string; readonly receivedDay: BusinessDate | null; readonly today: BusinessDate },
): { readonly verdict: CrViVerdict | null; readonly problems: readonly Issue[] } {
  const problems: Issue[] = []
  if (!(CR_VI_METHODS as readonly string[]).includes(input.method)) problems.push({ path: 'method', ...inWords(`A chromium VI result is tested by ${CR_VI_METHODS.join(' or ')}.`, `Il cromo VI si prova con ${CR_VI_METHODS.join(' o ')}.`) })
  const verdict = crViVerdict(input, facts.limitMgKg)
  problems.push(...verdict.problems)
  if (text(input.lab) === '' || text(input.lab).length > LAB_LIMITS.text) problems.push({ path: 'lab', ...inWords(`Name the laboratory, as on its report (at most ${LAB_LIMITS.text} characters).`, `Scrivi il laboratorio come sul suo rapporto (al massimo ${LAB_LIMITS.text} caratteri).`) })
  if (text(input.reportNumber).length > LAB_LIMITS.text) problems.push({ path: 'reportNumber', ...inWords(`At most ${LAB_LIMITS.text} characters.`, `Al massimo ${LAB_LIMITS.text} caratteri.`) })
  if (text(input.note).length > LAB_LIMITS.note) problems.push({ path: 'note', ...inWords(`At most ${LAB_LIMITS.note} characters.`, `Al massimo ${LAB_LIMITS.note} caratteri.`) })
  if (!isBusinessDate(input.testedOn)) problems.push({ path: 'testedOn', ...inWords('Expected the day of the test, YYYY-MM-DD.', 'Scrivi il giorno della prova.') })
  else if (input.testedOn > facts.today) problems.push({ path: 'testedOn', ...inWords(`The test day ${input.testedOn} is after today (${facts.today}).`, `Il giorno della prova, ${input.testedOn}, è dopo oggi (${facts.today}).`) })

  if (!(CR_VI_EVIDENCE as readonly string[]).includes(input.evidence)) {
    problems.push({ path: 'evidence', ...inWords(`Expected ${CR_VI_EVIDENCE.join(' or ')}.`, 'Scegli il tipo di prova tra quelli proposti.') })
  } else if (!evidenceAccepted(facts.rule, input.evidence)) {
    problems.push({ path: 'evidence', ...inWords(`The evidence rule in force asks for a lab report on every lot (Q14): ${EVIDENCE_WORDS.SUPPLIER_REPORT} does not count for lot ${facts.lotCode}.`, `La regola in vigore chiede un rapporto di laboratorio per ogni lotto: un rapporto del fornitore non vale per il lotto ${facts.lotCode}.`) })
  }
  const covers = [input.article, input.periodFrom, input.periodTo].some((value) => text(value) !== '')
  if (input.evidence === 'SUPPLIER_REPORT') {
    if (text(input.article) === '' || text(input.article).length > LAB_LIMITS.text) problems.push({ path: 'article', ...inWords("Name the article the supplier's report covers, as on the report.", 'Scrivi l’articolo che il rapporto del fornitore copre, come sul rapporto.') })
    const from = input.periodFrom ?? ''
    const to = input.periodTo ?? ''
    if (!isBusinessDate(from)) problems.push({ path: 'periodFrom', ...inWords("Expected the first day the supplier's report covers, YYYY-MM-DD.", 'Scrivi il primo giorno coperto dal rapporto del fornitore.') })
    if (!isBusinessDate(to)) problems.push({ path: 'periodTo', ...inWords("Expected the last day the supplier's report covers, YYYY-MM-DD.", 'Scrivi l’ultimo giorno coperto dal rapporto del fornitore.') })
    if (isBusinessDate(from) && isBusinessDate(to)) {
      if (from > to) problems.push({ path: 'periodTo', ...inWords('The period ends before it starts.', 'Il periodo finisce prima di iniziare.') })
      else if (facts.receivedDay !== null && (facts.receivedDay < from || facts.receivedDay > to)) {
        problems.push({ path: 'periodTo', ...inWords(`The supplier's report covers ${from} to ${to}; lot ${facts.lotCode} was received on ${facts.receivedDay}, outside that period.`, `Il rapporto del fornitore copre dal ${from} al ${to}; il lotto ${facts.lotCode} è arrivato il ${facts.receivedDay}, fuori da quel periodo.`) })
      }
    }
  } else if (covers) {
    problems.push({ path: 'article', ...inWords('Only a supplier report names the article and the period it covers.', 'Solo un rapporto del fornitore indica l’articolo e il periodo che copre.') })
  }
  return { verdict: problems.length === 0 ? verdict.verdict : null, problems }
}

// ---- what a result does to the lot ----------------------------------------------------------------------------------------

export type LotQualityStatus = 'QUARANTINE' | 'RELEASED' | 'REJECTED' | 'BLOCKED'
export type CrViStatus = 'NOT_REQUIRED' | 'PENDING' | 'PASS' | 'FAIL'

export interface LotFacts {
  readonly code: string
  readonly qualityStatus: LotQualityStatus
  readonly requiresCrViTest: boolean
  readonly crViStatus: CrViStatus
  readonly crViEvidence: CrViEvidence | null
  readonly crViMgKg: string | null
  readonly crViLimitMgKg: string | null
  readonly isPpeComponent: boolean
  /** The receiver's hold while the lot is in QUARANTINE (Lot.qualityNote), else null. */
  readonly holdNote: string | null
  /** Who received it (Lot.createdById). */
  readonly receivedById: string | null
}

export interface ResultEffect {
  readonly crViStatus: 'PASS' | 'FAIL'
  /** The lot's quality status after the result. */
  readonly qualityStatus: LotQualityStatus
  /** A later FAIL on a PASS: the earlier result is superseded and the lot's use is traced. */
  readonly laterFail: boolean
  readonly words: string
}

/** Whether a lot takes this result, and what it does; a string is the refusal in words. */
export function resultEffect(lot: Pick<LotFacts, 'code' | 'qualityStatus' | 'requiresCrViTest' | 'crViStatus'>, verdict: Verdict): ResultEffect | string {
  if (lot.qualityStatus === 'REJECTED') return `Lot ${lot.code} is rejected: it takes no new result.`
  if (!lot.requiresCrViTest || lot.crViStatus === 'NOT_REQUIRED') return `Lot ${lot.code} needs no chromium VI test: its material does not ask for one.`
  if (lot.crViStatus === 'FAIL') return `Lot ${lot.code} failed its chromium VI test already: a FAIL is final (${LAB_LAW}); reject the lot.`
  if (lot.crViStatus === 'PASS') {
    if (verdict === 'PASS') return `Lot ${lot.code} has a chromium VI PASS already; only a later FAIL on new evidence changes it.`
    const blocks = lot.qualityStatus === 'RELEASED'
    return {
      crViStatus: 'FAIL',
      qualityStatus: blocks ? 'BLOCKED' : lot.qualityStatus,
      laterFail: true,
      words: blocks
        ? `Lot ${lot.code} failed on later evidence: it is blocked, and the work orders it went to are listed.`
        : `Lot ${lot.code} failed on later evidence: it is never released.`,
    }
  }
  return {
    crViStatus: verdict,
    qualityStatus: lot.qualityStatus,
    laterFail: false,
    words: verdict === 'PASS' ? `Lot ${lot.code} has its chromium VI PASS.` : `Lot ${lot.code} failed its chromium VI test: reject it (back to the supplier or scrap).`,
  }
}

// ---- supplier documents (QHS-030) -----------------------------------------------------------------------------------------

/** What a supplier document of a lot is. */
export const LOT_DOCUMENT_KINDS = ['PPE_CERTIFICATE', 'CR_VI_STATEMENT', 'LWG_CERTIFICATE', 'FABRIC_TEST', 'OTHER'] as const
export type LotDocumentKind = (typeof LOT_DOCUMENT_KINDS)[number]

export const LOT_DOCUMENT_WORDS: Readonly<Record<LotDocumentKind, string>> = Object.freeze({
  PPE_CERTIFICATE: "the PPE component's certificate or declaration from the supplier",
  CR_VI_STATEMENT: "the supplier's chromium VI statement",
  LWG_CERTIFICATE: "the tannery's LWG certificate",
  FABRIC_TEST: 'a fabric test report',
  OTHER: 'another supplier document',
})
const LOT_DOCUMENT_WORDS_IT: Readonly<Record<LotDocumentKind, string>> = {
  PPE_CERTIFICATE: 'il certificato o la dichiarazione del fornitore per il componente DPI',
  CR_VI_STATEMENT: 'la dichiarazione del fornitore sul cromo VI',
  LWG_CERTIFICATE: 'il certificato LWG della conceria',
  FABRIC_TEST: 'un rapporto di prova del tessuto',
  OTHER: 'un altro documento del fornitore',
}
/** A figure and a day as an Italian page writes them. */
const inComma = (value: string): string => value.replace('.', ',')
const dayIt = (day: BusinessDate): string => day.split('-').reverse().join('/')

/**
 * The documents a lot must have before release (W1): a certified PPE component needs the supplier's certificate or
 * declaration for the lot. Leather, linings and fabrics need none in W1 (material profiles with their required
 * documents are W2b); they may still carry an LWG certificate or a test report.
 */
export function requiredDocuments(lot: Pick<LotFacts, 'isPpeComponent'>): LotDocumentKind[] {
  return lot.isPpeComponent ? ['PPE_CERTIFICATE'] : []
}

export interface DocumentInput {
  readonly kind: string
  readonly validTo?: string | null | undefined
  readonly note?: string | null | undefined
}

export function documentProblems(input: DocumentInput, today: BusinessDate): Issue[] {
  const problems: Issue[] = []
  if (!(LOT_DOCUMENT_KINDS as readonly string[]).includes(input.kind)) problems.push({ path: 'kind', ...inWords(`Expected ${LOT_DOCUMENT_KINDS.join(', ')}.`, 'Scegli il tipo di documento tra quelli proposti.') })
  if (input.validTo !== undefined && input.validTo !== null) {
    if (!isBusinessDate(input.validTo)) problems.push({ path: 'validTo', ...inWords('Expected the last day it is valid, YYYY-MM-DD.', 'Scrivi l’ultimo giorno in cui è valido.') })
    else if (input.validTo < today) problems.push({ path: 'validTo', ...inWords(`It expired on ${input.validTo}: attach a valid one.`, `È scaduto il ${input.validTo}: allega uno valido.`) })
  }
  if (text(input.note).length > LAB_LIMITS.note) problems.push({ path: 'note', ...inWords(`At most ${LAB_LIMITS.note} characters.`, `Al massimo ${LAB_LIMITS.note} caratteri.`) })
  if (input.kind === 'OTHER' && text(input.note) === '') problems.push({ path: 'note', ...inWords('Say what the document is.', 'Scrivi che documento è.') })
  return problems
}

// ---- the release checklist ------------------------------------------------------------------------------------------------

// B-W2b-GF5 (G369): INCOMING, the lot's incoming inspection, before who releases it.
export const CHECK_CODES = ['STATE', 'RECEIPT', 'MATERIAL', 'CR_VI', 'PPE_CERTIFICATE', 'SUPPLIER_DOCUMENTS', 'HOLD', 'INCOMING', 'RELEASER'] as const
export type CheckCode = (typeof CHECK_CODES)[number]
export type CheckState = 'OK' | 'OPEN' | 'NOT_NEEDED'

export interface Check {
  readonly code: CheckCode
  readonly state: CheckState
  /** What is true now, in words, and the same in Italian. */
  readonly words: string
  readonly wordsIt: string
  /** How to clear it (OPEN only): what to do, and where; and the same in Italian. */
  readonly fix: string | null
  readonly fixIt: string | null
  /**
   * owr-ov-f2 (BLOCKS F25, the override kit): an OPEN check a holder of the release right passes with a reason (left out: no).
   * Only the incoming inspection still open; Cr VI, a PPE certificate, the documents, the four eyes and the inspection's own
   * results stay hard.
   */
  readonly overridable?: boolean | undefined
  /** The incoming inspection it speaks of, while it is still open: the page opens it. */
  readonly inspection?: { readonly id: string; readonly number: string } | undefined
}

export interface ReleaseFacts {
  readonly lot: LotFacts
  /** The receipt it came with (null: opening stock). */
  readonly receipt: { readonly number: string; readonly status: 'OPEN' | 'POSTED' | 'REVERSED' | 'CANCELLED' } | null
  readonly rule: EvidenceRule
  /** A VALID certificate in the register that covers the lot's item today (certified PPE components). */
  readonly ppeCertificate: { readonly number: string; readonly standard: string; readonly validTo: BusinessDate } | null
  /** The lot's supplier documents in force (attached, file available). */
  readonly documents: readonly { readonly kind: LotDocumentKind; readonly validTo: BusinessDate | null }[]
  readonly today: BusinessDate
  /** The person who would release it (the viewer; null: no one in particular). */
  readonly releaserId: string | null
  /** They received it, it is no part that protects, and nobody else could release it (approvals/alone, door LOTS). */
  readonly alone?: boolean
  /** B-W2b-GF5 (G369): the lot's incoming inspection in force (its open one, else its newest decided); null: none recorded. */
  readonly incoming: IncomingReleaseFacts | null
  /** Leather made where it arrived: what nobody wrote about it yet (product/materials/rules leatherFactsMissing); empty or left out: whole. */
  readonly leatherMissing?: readonly LeatherFact[] | undefined
}

// ---- B-W2b-GF5 (G369): the incoming inspection in the release checklist ----------------------------------------------------

/**
 * What the lab reads of the lot's incoming inspection (B-W2b-98, -111; its own, or its parent's for a lot made by a split):
 * the open one, else the newest decided one. Quality releases only what passed: an open inspection waits for its decision,
 * a lot rejected whole is never released, and what an inspection did not accept (rejected, to sort) is on hold or gone
 * before the rest of the lot is released (hides one by one; a lot counted in units by what is still in it).
 */
export interface IncomingReleaseFacts {
  readonly id?: string | undefined
  readonly number: string
  readonly status: 'OPEN' | 'DECIDED'
  /** DECIDED: what it said for the lot (factory-domain quality/incoming nextStepOf); null while OPEN. */
  readonly step: 'RELEASE' | 'REJECT' | 'SORT' | 'RELEASE_PART' | null
  readonly accepted: string | null
  readonly rejected: string | null
  readonly toSort: string | null
  /** The unit it counted the lot in (HIDE, PCS, M …). */
  readonly uom: string
  /** The whole lot accepted over a failed sample: the inspector's reason. */
  readonly overrideReason: string | null
  /** Hides it did not accept still in the lot, neither on hold nor decided by quality since (their codes). */
  readonly unheldHides: readonly string[]
  /** A lot not counted by hide: how much of what it did not accept is still in the lot, in its unit (null: none left). */
  readonly notAcceptedLeft: string | null
}

const SHOWN_HIDES = 10
const hideList = (codes: readonly string[], more: (count: number) => string): string => (codes.length <= SHOWN_HIDES ? codes.join(', ') : `${codes.slice(0, SHOWN_HIDES).join(', ')} ${more(codes.length - SHOWN_HIDES)}`)
const amountOf = (value: string | null): string => new Dec(value ?? '0').toFixed()
const unitOf = (amount: string, uom: string): string => (uom === 'HIDE' ? (amount === '1' ? 'hide' : 'hides') : uom.toLowerCase())
const unitItOf = (amount: string, uom: string): string => (uom === 'HIDE' ? (amount === '1' ? 'pelle' : 'pelli') : unitShort(uom as Uom, 'it'))

function incomingCheck(incoming: IncomingReleaseFacts | null, mode: ChecklistMode): Check {
  if (incoming === null) return notNeeded('INCOMING', say('No incoming inspection is recorded for this lot.', 'Per questo lotto non c’è nessuna ispezione in arrivo.'))
  const n = incoming.number
  // owr-ov-f2 (BLOCKS F25): passed with a reason ("release under concession"); the inspection stays open.
  if (incoming.status === 'OPEN')
    return {
      ...open('INCOMING', say(`Incoming inspection ${n} is still open: the lot waits for its decision.`, `L’ispezione in ingresso ${n} è ancora aperta: il lotto aspetta la sua decisione.`), say('Finish and sign the incoming inspection first (Quality › Inspections).', 'Prima finisci e firma l’ispezione in arrivo (Qualità › Ispezioni).')),
      overridable: true,
      ...(incoming.id ? { inspection: { id: incoming.id, number: n } } : {}),
    }
  switch (incoming.step) {
    case 'REJECT':
      return open(
        'INCOMING',
        say(`Incoming inspection ${n} rejected the whole lot: it is never released.`, `L’ispezione in arrivo ${n} ha respinto tutto il lotto: non si rilascia mai.`),
        mode === 'RELEASE' ? say('Reject the lot: it goes back to the supplier.', 'Scarta il lotto: torna al fornitore.') : say('Reject the lot.', 'Scarta il lotto.'),
      )
    case 'SORT':
    case 'RELEASE_PART': {
      const notAccepted = new Dec(incoming.rejected ?? '0').plus(incoming.toSort ?? '0').toFixed()
      if (incoming.unheldHides.length > 0) {
        const one = incoming.unheldHides.length === 1
        return open(
          'INCOMING',
          say(
            `Incoming inspection ${n} did not accept ${one ? 'hide' : 'hides'} ${hideList(incoming.unheldHides, (count) => `and ${count} more`)}: ${one ? 'it is' : 'they are'} not on hold.`,
            `L’ispezione in arrivo ${n} non ha accettato ${one ? 'la pelle' : 'le pelli'} ${hideList(incoming.unheldHides, (count) => `e altre ${count}`)}: non ${one ? 'è bloccata' : 'sono bloccate'}.`,
          ),
          say('Hold them (Quality › Holds) or return them to the tannery first: the rest of the lot is released with them held.', 'Prima bloccale (Qualità › Blocchi) o rendile alla conceria: il resto del lotto si rilascia con queste bloccate.'),
        )
      }
      if (incoming.notAcceptedLeft !== null && new Dec(incoming.notAcceptedLeft).greaterThan(0)) {
        const left = amountOf(incoming.notAcceptedLeft)
        return open(
          'INCOMING',
          say(
            `Incoming inspection ${n} did not accept ${notAccepted} ${unitOf(notAccepted, incoming.uom)} of the lot: ${left} ${unitOf(left, incoming.uom)} of it ${left === '1' ? 'is' : 'are'} still in the lot.`,
            `L’ispezione in arrivo ${n} non ha accettato ${inComma(notAccepted)} ${unitItOf(notAccepted, incoming.uom)} del lotto: nel lotto ce ne sono ancora ${inComma(left)} ${unitItOf(left, incoming.uom)}.`,
          ),
          say(
            'Return what was not accepted to the supplier (Purchasing › Claims), or reject the lot; a new inspection that accepts it clears this.',
            'Rendi al fornitore ciò che non è stato accettato (Acquisti › Reclami), oppure scarta il lotto; una nuova ispezione che lo accetta chiude questo punto.',
          ),
        )
      }
      const accepted = amountOf(incoming.accepted)
      return ok(
        'INCOMING',
        say(
          `Incoming inspection ${n} accepted ${accepted} ${unitOf(accepted, incoming.uom)}; what it did not accept is on hold or no longer in the lot.`,
          `L’ispezione in arrivo ${n} ha accettato ${inComma(accepted)} ${unitItOf(accepted, incoming.uom)}; ciò che non ha accettato è bloccato o non è più nel lotto.`,
        ),
      )
    }
    default:
      return ok(
        'INCOMING',
        incoming.overrideReason
          ? say(`Incoming inspection ${n} accepted the whole lot over its sample, with the reason: ${incoming.overrideReason}`, `L’ispezione in arrivo ${n} ha accettato tutto il lotto nonostante il campione, con questo motivo: ${incoming.overrideReason}`)
          : say(`Incoming inspection ${n} accepted the whole lot.`, `L’ispezione in arrivo ${n} ha accettato tutto il lotto.`),
      )
  }
}

export type ChecklistMode = 'RELEASE' | 'UNBLOCK'

export interface Checklist {
  readonly mode: ChecklistMode
  readonly checks: Check[]
  readonly open: Check[]
  readonly ready: boolean
  /** "Ready to release" or "Release · 2 checks open". */
  readonly words: string
}

interface Said {
  readonly en: string
  readonly it: string
}
const say = (en: string, it: string): Said => ({ en, it })
const ok = (code: CheckCode, words: Said): Check => ({ code, state: 'OK', words: words.en, wordsIt: words.it, fix: null, fixIt: null })
const notNeeded = (code: CheckCode, words: Said): Check => ({ ...ok(code, words), state: 'NOT_NEEDED' })
const open = (code: CheckCode, words: Said, fix: Said | null): Check => ({ code, state: 'OPEN', words: words.en, wordsIt: words.it, fix: fix?.en ?? null, fixIt: fix?.it ?? null })

function stateCheck(lot: LotFacts, mode: ChecklistMode): Check {
  const wanted = mode === 'RELEASE' ? 'QUARANTINE' : 'BLOCKED'
  const { code } = lot
  if (lot.qualityStatus === wanted) return ok('STATE', mode === 'RELEASE' ? say(`Lot ${code} is in quarantine.`, `Il lotto ${code} è in quarantena.`) : say(`Lot ${code} is blocked.`, `Il lotto ${code} è bloccato.`))
  switch (lot.qualityStatus) {
    case 'RELEASED':
      return open('STATE', say(`Lot ${code} is released already: usable stock.`, `Il lotto ${code} è già rilasciato: si può usare.`), null)
    case 'REJECTED':
      return open('STATE', say(`Lot ${code} is rejected: that is final, it is never used.`, `Il lotto ${code} è scartato: è definitivo, non si usa mai.`), null)
    case 'BLOCKED':
      return open('STATE', say(`Lot ${code} is blocked after its release.`, `Il lotto ${code} è stato bloccato dopo il rilascio.`), say('Release it again with Unblock, once the finding is cleared.', 'Rilascialo di nuovo con Sblocca, quando il problema è risolto.'))
    default:
      return open('STATE', say(`Lot ${code} is in quarantine, not blocked.`, `Il lotto ${code} è in quarantena, non bloccato.`), say('Release it from quarantine instead.', 'Rilascialo dalla quarantena.'))
  }
}

function receiptCheck(receipt: ReleaseFacts['receipt']): Check {
  if (receipt === null) return notNeeded('RECEIPT', say('Opening stock: no receipt.', 'Giacenza iniziale: nessun ricevimento.'))
  const { number } = receipt
  switch (receipt.status) {
    case 'POSTED':
      return ok('RECEIPT', say(`Received with ${number}.`, `Ricevuto con ${number}.`))
    case 'REVERSED':
      return open('RECEIPT', say(`Receipt ${number} was reversed: its lots are never released.`, `Il ricevimento ${number} è stato annullato: i suoi lotti non si rilasciano mai.`), null)
    default:
      return open('RECEIPT', say(`Receipt ${number} is ${receipt.status}: nothing of it is in stock.`, `Il ricevimento ${number} ${receipt.status === 'OPEN' ? 'è ancora aperto' : 'è annullato'}: niente è a magazzino.`), null)
  }
}

const LEATHER_FACT_WORDS: Readonly<Record<LeatherFact, Said>> = {
  animalSpecies: say('its animal', 'l’animale'),
  tannage: say('its tannage', 'la concia'),
  grade: say('its selection', 'la scelta'),
  thicknessMinMm: say('its thickness', 'lo spessore'),
  thicknessMaxMm: say('its thickness', 'lo spessore'),
}

/** Leather taken in before anybody knew what it is goes to no work until its material says it. Said only then: every other lot is known. */
function materialCheck(missing: readonly LeatherFact[]): Check[] {
  if (missing.length === 0) return []
  const list = (of: keyof Said) => [...new Set(missing.map((fact) => LEATHER_FACT_WORDS[fact][of]))].join(', ')
  return [open('MATERIAL', say(`Nobody wrote yet what this leather is: ${list('en')}.`, `Nessuno ha ancora scritto che pelle è: ${list('it')}.`), say('Write it on its material (Products › Materials).', 'Scrivilo nel suo materiale (Prodotti › Materiali).'))]
}

function crViCheck(lot: LotFacts, rule: EvidenceRule): Check {
  if (!lot.requiresCrViTest) return notNeeded('CR_VI', say('Needs no chromium VI test.', 'Non serve la prova del cromo VI.'))
  const limit = shown(lot.crViLimitMgKg ?? LEGAL_CR_VI_LIMIT)
  const limitIt = inComma(limit)
  const lotReport = say('Record the result of a lab report on this lot.', 'Registra il risultato di un rapporto di laboratorio su questo lotto.')
  switch (lot.crViStatus) {
    case 'PASS': {
      const evidence = lot.crViEvidence ?? 'LOT_REPORT'
      if (!evidenceAccepted(rule, evidence)) {
        return open(
          'CR_VI',
          say(
            `Its chromium VI PASS rests on ${EVIDENCE_WORDS.SUPPLIER_REPORT}, and the evidence rule in force asks for a lab report on every lot (Q14).`,
            `Il suo cromo VI è superato con ${EVIDENCE_WORDS_IT.SUPPLIER_REPORT}, ma la regola in vigore chiede un rapporto di laboratorio per ogni lotto.`,
          ),
          lotReport,
        )
      }
      const measured = lot.crViMgKg === null ? null : shown(lot.crViMgKg)
      return ok(
        'CR_VI',
        say(
          `Chromium VI PASS: ${measured === null ? 'not detected' : `${measured} mg/kg`}, below the limit of ${limit} mg/kg (${EVIDENCE_WORDS[evidence]}).`,
          `Cromo VI superato: ${measured === null ? 'non rilevato' : `${inComma(measured)} mg/kg`}, sotto il limite di ${limitIt} mg/kg (${EVIDENCE_WORDS_IT[evidence]}).`,
        ),
      )
    }
    case 'FAIL':
      return open(
        'CR_VI',
        say(`Failed its chromium VI test (at or above ${limit} mg/kg): it is never released (${LAB_LAW}).`, `Non ha superato la prova del cromo VI (${limitIt} mg/kg o più): non si rilascia mai (${LAB_LAW_IT}).`),
        say('Reject the lot: back to the supplier or scrap.', 'Scarta il lotto: torna al fornitore o si butta.'),
      )
    default:
      return open(
        'CR_VI',
        say(`Waits for its chromium VI result (limit ${limit} mg/kg, ${LAB_LAW}).`, `Aspetta il risultato del cromo VI (limite ${limitIt} mg/kg, ${LAB_LAW_IT}).`),
        rule === 'LOT_REPORT_REQUIRED'
          ? lotReport
          : say(
              "Record the result of a lab report on this lot, or of the supplier's report covering the article and the period.",
              'Registra il risultato di un rapporto di laboratorio su questo lotto, o del rapporto del fornitore che copre l’articolo e il periodo.',
            ),
      )
  }
}

function certificateCheck(lot: LotFacts, certificate: ReleaseFacts['ppeCertificate']): Check {
  if (!lot.isPpeComponent) return notNeeded('PPE_CERTIFICATE', say('Not a certified PPE component.', 'Non è un componente DPI certificato.'))
  if (certificate) {
    const { number, standard, validTo } = certificate
    return ok('PPE_CERTIFICATE', say(`Certificate ${number} (${standard}) covers the component, valid to ${validTo}.`, `Il certificato ${number} (${standard}) copre il componente, valido fino al ${dayIt(validTo)}.`))
  }
  return open(
    'PPE_CERTIFICATE',
    say('No valid certificate in the register covers this PPE component today (Reg. (EU) 2016/425).', 'Oggi nessun certificato valido del registro copre questo componente DPI (Reg. (UE) 2016/425).'),
    say('Register its certificate with what it covers in Compliance › Certificates.', 'Registra il suo certificato con ciò che copre in Conformità › Certificati.'),
  )
}

function documentsCheck(lot: LotFacts, documents: ReleaseFacts['documents'], today: BusinessDate): Check {
  const needed = requiredDocuments(lot)
  if (needed.length === 0) return notNeeded('SUPPLIER_DOCUMENTS', say('This material needs no supplier documents.', 'Per questo materiale non servono documenti del fornitore.'))
  const missing: LotDocumentKind[] = []
  const expired: LotDocumentKind[] = []
  for (const kind of needed) {
    const ofKind = documents.filter((document) => document.kind === kind)
    if (ofKind.some((document) => document.validTo === null || document.validTo >= today)) continue
    if (ofKind.length > 0) expired.push(kind)
    else missing.push(kind)
  }
  const named = (words: Readonly<Record<LotDocumentKind, string>>, late: string) => [...missing.map((kind) => words[kind]), ...expired.map((kind) => `${words[kind]} ${late}`)].join('; ')
  if (missing.length === 0 && expired.length === 0) {
    return ok('SUPPLIER_DOCUMENTS', say(`The supplier documents are here: ${needed.map((kind) => LOT_DOCUMENT_WORDS[kind]).join(', ')}.`, `I documenti del fornitore ci sono: ${needed.map((kind) => LOT_DOCUMENT_WORDS_IT[kind]).join(', ')}.`))
  }
  return open('SUPPLIER_DOCUMENTS', say(`Missing supplier documents: ${named(LOT_DOCUMENT_WORDS, 'expired')}.`, `Mancano documenti del fornitore: ${named(LOT_DOCUMENT_WORDS_IT, '(scaduto)')}.`), say('Attach them to the lot.', 'Allegali al lotto.'))
}

function holdCheck(lot: LotFacts, mode: ChecklistMode): Check {
  if (mode === 'UNBLOCK' || lot.qualityStatus !== 'QUARANTINE' || lot.holdNote === null) return notNeeded('HOLD', say('No hold from the receipt.', 'Nessun blocco dal ricevimento.'))
  return open('HOLD', say(`Held at receipt: ${lot.holdNote}`, `Bloccato al ricevimento: ${lot.holdNote}`), say('Check what the receiver held it for, then clear the hold with what you found.', 'Guarda perché chi l’ha ricevuto l’ha bloccato, poi togli il blocco e scrivi che cosa hai trovato.'))
}

function releaserCheck(lot: LotFacts, releaserId: string | null, alone: boolean): Check {
  if (alone && releaserId !== null && releaserId === lot.receivedById) return ok('RELEASER', say('Received and released by the same person: nobody else in the company could.', 'Ricevuto e rilasciato dalla stessa persona: nell’azienda nessun altro poteva.'))
  if (releaserId !== null && lot.receivedById !== null && releaserId === lot.receivedById) {
    return open('RELEASER', say('You received this lot: another person with the quality role releases it (four eyes).', 'Hai ricevuto tu questo lotto: lo rilascia un’altra persona della qualità (quattro occhi).'), null)
  }
  return ok('RELEASER', say('Released by a person with the quality role who did not receive it.', 'Lo rilascia una persona della qualità che non l’ha ricevuto.'))
}

/**
 * The release checklist of a lot (design lt-release, ts-release; QHS-030): every check with its state and words, the
 * open ones with how to clear them. RELEASE: from quarantine; UNBLOCK: a blocked lot released again (the same checks
 * but the receiver's hold, which only a quarantine has).
 */
export function releaseChecklist(facts: ReleaseFacts, mode: ChecklistMode = 'RELEASE'): Checklist {
  const checks = [
    stateCheck(facts.lot, mode),
    receiptCheck(facts.receipt),
    ...materialCheck(facts.leatherMissing ?? []),
    crViCheck(facts.lot, facts.rule),
    certificateCheck(facts.lot, facts.ppeCertificate),
    documentsCheck(facts.lot, facts.documents, facts.today),
    holdCheck(facts.lot, mode),
    // B-W2b-GF5 (G369): quality releases only what passed its incoming inspection.
    incomingCheck(facts.incoming, mode),
    releaserCheck(facts.lot, facts.releaserId, facts.alone === true && !facts.lot.isPpeComponent),
  ]
  const opened = checks.filter((check) => check.state === 'OPEN')
  const verb = mode === 'RELEASE' ? 'Release' : 'Unblock'
  return {
    mode,
    checks,
    open: opened,
    ready: opened.length === 0,
    words: opened.length === 0 ? `Ready to ${verb.toLowerCase()}` : `${verb} · ${opened.length} ${opened.length === 1 ? 'check' : 'checks'} open`,
  }
}

/**
 * owr-ov-f2 (design/finish-audit-2026-12-03 BLOCKS F25; the Owner 2026-12-04: "everything should be able to be overridden"): the
 * open checks sorted for the override kit — the hard ones (refused as today, `checklistRefusal`) and the warning a holder of
 * the release right passes with a reason: the incoming inspection still open (LOT_INCOMING_OPEN, "release under
 * concession": the inspection stays open and its finding on the record). A lot the inspection rejected, or what it did not
 * accept still in the lot, Cr VI (REACH), a PPE certificate (Reg. (EU) 2016/425) and the four eyes never pass.
 */
export const LOT_INCOMING_OPEN = 'LOT_INCOMING_OPEN'

export function releaseOverrides(list: Checklist): { readonly hard: Check[]; readonly warnings: CheckResult[] } {
  const hard = list.open.filter((check) => !check.overridable)
  const warnings: CheckResult[] = list.open
    .filter((check) => check.overridable && check.code === 'INCOMING')
    .map((check) => ({
      code: LOT_INCOMING_OPEN,
      ...inBoth(
        `${check.words} Released under concession, it is usable at once; the inspection stays open and its finding stays on the lot.`,
        `${check.wordsIt} Rilasciato in concessione, si può usare subito; l’ispezione resta aperta e ciò che ha trovato resta sul lotto.`,
      ),
      overridable: true,
    }))
  return { hard, warnings }
}

/** The refusal of a release (or unblock) with every open check, in words (issue paths `checks/<CODE>`). */
export function checklistRefusal(list: Checklist, code: string): { readonly message: string; readonly issues: Issue[] } {
  const verb = list.mode === 'RELEASE' ? 'released' : 'released again'
  return {
    message: `Lot ${code} cannot be ${verb} yet: ${list.open.map((check) => check.words).join(' ')}`,
    issues: list.open.map((check) => {
      const words = say([check.words, check.fix].filter(Boolean).join(' '), [check.wordsIt, check.fixIt].filter(Boolean).join(' '))
      return { path: `checks/${check.code}`, message: words.en, words }
    }),
  }
}

/** The typed confirmation: the lot's own code (spaces around it and letter case do not matter). */
export function codeMatches(typed: string, code: string): boolean {
  return typed.trim().toUpperCase() === code.trim().toUpperCase()
}

// ---- reject, block, clear the hold ------------------------------------------------------------------------------------------

/** Why a lot cannot be rejected now (null: it can). From QUARANTINE or BLOCKED; REJECTED is final. */
export function rejectProblem(lot: Pick<LotFacts, 'code' | 'qualityStatus'>): string | null {
  if (lot.qualityStatus === 'REJECTED') return `Lot ${lot.code} is rejected already.`
  if (lot.qualityStatus === 'RELEASED') return `Lot ${lot.code} is released: block it first (with the reason), then reject it.`
  return null
}

/** Why a lot cannot be blocked now (null: it can). Only a RELEASED lot is blocked; quarantine already holds the others. */
export function blockProblem(lot: Pick<LotFacts, 'code' | 'qualityStatus'>): string | null {
  switch (lot.qualityStatus) {
    case 'RELEASED':
      return null
    case 'BLOCKED':
      return `Lot ${lot.code} is blocked already.`
    case 'REJECTED':
      return `Lot ${lot.code} is rejected: that is final.`
    default:
      return `Lot ${lot.code} is in quarantine: it is not usable already; reject it, or release it when its checks pass.`
  }
}

/** Why the receiver's hold cannot be cleared now (null: it can): a lot in quarantine with a hold, by another person. */
export function clearHoldProblem(lot: Pick<LotFacts, 'code' | 'qualityStatus' | 'holdNote' | 'receivedById'>, personId: string | null, alone = false): string | null {
  if (lot.qualityStatus !== 'QUARANTINE') return `Lot ${lot.code} is not in quarantine: it has no hold from the receipt.`
  if (lot.holdNote === null) return `Lot ${lot.code} has no hold from the receipt.`
  if (!alone && personId !== null && personId === lot.receivedById) return 'You received this lot and held it: another person with the quality role checks it and clears the hold (four eyes).'
  return null
}

/** A decision's reason: required, at most 500 characters. */
export function reasonProblem(reason: string | null | undefined, path = 'reason'): Issue | null {
  const value = text(reason)
  if (value === '') return { path, ...inWords('Give the reason.', 'Scrivi il motivo.') }
  if (value.length > LAB_LIMITS.note) return { path, ...inWords(`At most ${LAB_LIMITS.note} characters.`, `Al massimo ${LAB_LIMITS.note} caratteri.`) }
  return null
}
