import { CERTIFICATE_KINDS, certificateKindOf } from '../../../compliance/certificates-depth/bodies'
import { CLAIM_KINDS, CLAIM_SCOPES, CLAIM_STATES } from '../../../compliance/claims/rules'
import { CERTIFICATE_STATUSES } from '../../../compliance/certificates/rules'
import { COVERAGE_KINDS } from '../../../compliance/declarations/coverage'
import { LABEL_KINDS, LABEL_TEMPLATE_STATUSES } from '../../../compliance/labels/rules'
import { SHOWN_STATUSES } from '../../../compliance/declarations-asked/rules'
import { GAP_TYPES } from '../../../compliance/reports/rules'
import { COMPLIANCE_GATES } from '../../../compliance/requirements/rules'
import { BOARD_STATUSES } from '../../../compliance/status/board'
import { REGISTER_KINDS, REGISTER_RISKS, REGISTER_SOURCE_TYPES, REGISTER_STATUSES } from '../../../compliance/register/rules'
import { ACCIDENT_OUTCOMES, REPORT_STATUSES, SAFETY_SOURCES } from '../../../sales/safety-reports/rules'
import { DECLARATION_KINDS, RULE_CODES, RULE_MATERIAL_KINDS, RULE_SOURCES, SUBSTANCE_LISTS, SUBSTANCE_STATUSES, SUBSTANCE_TESTS } from '../../../compliance/substances/rules'
import { PLAN_STATUSES, TEST_FREQUENCIES } from '../../../compliance/test-plans/rules'
import { CR_VI_STATUSES } from '../../../planning/usable'
import { ASSESSMENT_STATUSES, TECHNICAL_FILE_STATUSES } from '../../../compliance/techfiles/rules'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST, rowTest, type Ask, type RowValues } from '../spec'

/**
 * N33 — the filter bars of Compliance. A list that is read whole (a register the page counts, searches and warns from) keeps its row
 * values here too (`…_VALUES`): the screen and the Export file run the same test.
 */

// ---- certificates -----------------------------------------------------------------------------------------------------------

/**
 * Compliance › Certificates. `product`, `material`: what an active coverage of it covers. `holder`: our company or the brand. `validUntil`
 * late: past its last valid day, unless it never counted (a draft) or was withdrawn.
 */
export const CERTIFICATE_FILTERS = listFilters({
  list: 'compliance.certificates',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'holder', kind: 'choice' },
    { key: 'standard', kind: 'choice', codes: true },
    { key: 'kind', kind: 'choice', values: CERTIFICATE_KINDS },
    { key: 'status', kind: 'choice', values: CERTIFICATE_STATUSES },
    { key: 'validUntil', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'body', kind: 'choice', codes: true },
  ],
})

/** What a certificate of the register says for its bar. */
export interface CertificateBarRow {
  readonly companyId: string | null
  readonly holderPartyId: string | null
  readonly standard: string
  readonly status: string
  readonly validTo: string
  readonly notifiedBodyNumber: string
  /** What its active coverages cover. */
  readonly covered?: { readonly styles: readonly { readonly id: string }[]; readonly items: readonly { readonly id: string }[] } | undefined
}
const CERTIFICATE_VALUES: RowValues<typeof CERTIFICATE_FILTERS, CertificateBarRow> = {
  product: (row) => row.covered?.styles.map((style) => style.id),
  material: (row) => row.covered?.items.map((item) => item.id),
  holder: (row) => row.holderPartyId ?? row.companyId,
  standard: (row) => row.standard,
  kind: (row) => certificateKindOf(row.standard),
  status: (row) => row.status,
  validUntil: (row) => ({ day: row.validTo, open: row.status !== 'DRAFT' && row.status !== 'WITHDRAWN' }),
  body: (row) => row.notifiedBodyNumber,
}
export const certificateTest = (asks: ReadonlyMap<string, Ask>, today: string): ((row: CertificateBarRow) => boolean) => rowTest<typeof CERTIFICATE_FILTERS, CertificateBarRow>(CERTIFICATE_FILTERS, asks, CERTIFICATE_VALUES, today)

// ---- labels -----------------------------------------------------------------------------------------------------------------

/** Compliance › Labels & marking. `maker`: the maker named on the label, as it is written there. */
export const LABEL_FILTERS = listFilters({
  list: 'compliance.labels',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'status', kind: 'choice', values: LABEL_TEMPLATE_STATUSES },
    { key: 'kind', kind: 'choice', values: LABEL_KINDS },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'maker', kind: 'choice', codes: true },
  ],
})

export interface LabelBarRow {
  readonly styleId: string | null
  readonly status: string
  readonly kind?: string | undefined
  readonly languages: readonly string[]
  readonly makerName: string
}
const LABEL_VALUES: RowValues<typeof LABEL_FILTERS, LabelBarRow> = {
  product: (row) => row.styleId,
  status: (row) => row.status,
  kind: (row) => row.kind ?? 'PPE_GARMENT',
  language: (row) => row.languages,
  maker: (row) => row.makerName,
}
export const labelTest = (asks: ReadonlyMap<string, Ask>): ((row: LabelBarRow) => boolean) => rowTest<typeof LABEL_FILTERS, LabelBarRow>(LABEL_FILTERS, asks, LABEL_VALUES, '')

// ---- technical files --------------------------------------------------------------------------------------------------------

/** Compliance › Technical files. `risk`: the newest risk assessment of the file (NONE: not written yet); `certificate`: the one the file names. */
export const TECHNICAL_FILE_FILTERS = listFilters({
  list: 'compliance.techfiles',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'status', kind: 'choice', values: TECHNICAL_FILE_STATUSES },
    { key: 'risk', kind: 'choice', values: ['NONE', ...ASSESSMENT_STATUSES] },
    { key: 'certificate', kind: 'choice' },
    { key: 'keeper', kind: 'choice' },
  ],
})

export interface TechnicalFileBarRow {
  readonly style: { readonly id: string }
  readonly status: string
  readonly risk: { readonly status: string } | null
  readonly certificate: { readonly id: string } | null
  readonly keeper: { readonly id: string } | null
}
const TECHNICAL_FILE_VALUES: RowValues<typeof TECHNICAL_FILE_FILTERS, TechnicalFileBarRow> = {
  product: (row) => row.style.id,
  status: (row) => row.status,
  risk: (row) => row.risk?.status ?? 'NONE',
  certificate: (row) => row.certificate?.id,
  keeper: (row) => row.keeper?.id,
}
export const technicalFileTest = (asks: ReadonlyMap<string, Ask>): ((row: TechnicalFileBarRow) => boolean) => rowTest<typeof TECHNICAL_FILE_FILTERS, TechnicalFileBarRow>(TECHNICAL_FILE_FILTERS, asks, TECHNICAL_FILE_VALUES, '')

// ---- declarations and instructions --------------------------------------------------------------------------------------------

const DOCUMENT_STATUSES = ['DRAFT', 'ISSUED', 'SUPERSEDED', 'WITHDRAWN'] as const
const DOCUMENT_ORIGINS = ['SIGNED', 'GENERATED'] as const

/** Compliance › Declarations & instructions, every document. `certificate`: the one the document cites. */
export const DECLARATION_FILTERS = listFilters({
  list: 'compliance.declarations',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: COVERAGE_KINDS },
    { key: 'status', kind: 'choice', values: DOCUMENT_STATUSES },
    { key: 'origin', kind: 'choice', values: DOCUMENT_ORIGINS },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'certificate', kind: 'choice' },
  ],
})

/** The language coverage above it (style and kind × languages). `language`: a language that is missing. */
export const COVERAGE_FILTERS = listFilters({
  list: 'compliance.declarations.coverage',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: COVERAGE_KINDS },
    { key: 'language', kind: 'choice', codes: true },
  ],
})

export interface CoverageBarRow {
  readonly style: { readonly id: string }
  readonly kind: string
  readonly cells: readonly { readonly language: string; readonly state: string }[]
}
const COVERAGE_VALUES: RowValues<typeof COVERAGE_FILTERS, CoverageBarRow> = {
  product: (row) => row.style.id,
  kind: (row) => row.kind,
  language: (row) => row.cells.filter((cell) => cell.state === 'MISSING').map((cell) => cell.language),
}
export const coverageTest = (asks: ReadonlyMap<string, Ask>): ((row: CoverageBarRow) => boolean) => rowTest<typeof COVERAGE_FILTERS, CoverageBarRow>(COVERAGE_FILTERS, asks, COVERAGE_VALUES, '')

// ---- tests and substances -----------------------------------------------------------------------------------------------------

export const LAB_LOT_STATUSES = ['QUARANTINE', 'RELEASED', 'REJECTED', 'BLOCKED'] as const

/** Compliance › Tests & substances, the lots. `crVi`: the chromium VI result (a lot that needs no test: NOT_REQUIRED); `tested`: the day of that result. */
export const LOT_TEST_FILTERS = listFilters({
  list: 'compliance.tests',
  fields: [
    { key: 'material', kind: 'choice' },
    { key: 'supplier', kind: 'choice' },
    { key: 'status', kind: 'choice', values: LAB_LOT_STATUSES },
    { key: 'crVi', kind: 'choice', values: CR_VI_STATUSES },
    { key: 'tested', kind: 'day', words: [...PAST, 'none'] },
    { key: 'site', kind: 'choice' },
  ],
})

const YES_NO = ['yes', 'no'] as const

/** The restricted substances. The archived ones are shown when the Status asks for them, or with "Show archived". */
export const SUBSTANCE_FILTERS = listFilters({
  list: 'compliance.tests.substances',
  fields: [
    { key: 'list', kind: 'choice', values: SUBSTANCE_LISTS },
    { key: 'group', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', values: SUBSTANCE_STATUSES },
  ],
})

export interface SubstanceBarRow {
  readonly lists: readonly string[]
  readonly groupCode: string | null
  readonly status: string
}
const SUBSTANCE_VALUES: RowValues<typeof SUBSTANCE_FILTERS, SubstanceBarRow> = { list: (row) => row.lists, group: (row) => row.groupCode, status: (row) => row.status }
export const substanceTest = (asks: ReadonlyMap<string, Ask>): ((row: SubstanceBarRow) => boolean) => rowTest<typeof SUBSTANCE_FILTERS, SubstanceBarRow>(SUBSTANCE_FILTERS, asks, SUBSTANCE_VALUES, '')

/** The substance rules. `materialKind`: the kinds it reaches (a rule that names none reaches every material); `on`: its switch. */
export const SUBSTANCE_RULE_FILTERS = listFilters({
  list: 'compliance.tests.rules',
  fields: [
    { key: 'rule', kind: 'choice', values: RULE_CODES },
    { key: 'materialKind', kind: 'choice', values: RULE_MATERIAL_KINDS },
    { key: 'source', kind: 'choice', values: RULE_SOURCES },
    { key: 'brand', kind: 'choice' },
    { key: 'on', kind: 'choice', values: YES_NO },
    { key: 'status', kind: 'choice', values: SUBSTANCE_STATUSES },
  ],
})

export interface SubstanceRuleBarRow {
  readonly code: string
  readonly materialKinds: readonly string[]
  readonly source: string
  readonly customer: { readonly id: string } | null
  readonly switchedOn: boolean
  readonly status: string
}
const SUBSTANCE_RULE_VALUES: RowValues<typeof SUBSTANCE_RULE_FILTERS, SubstanceRuleBarRow> = {
  rule: (row) => row.code,
  materialKind: (row) => (row.materialKinds.length === 0 ? RULE_MATERIAL_KINDS : row.materialKinds),
  source: (row) => row.source,
  brand: (row) => row.customer?.id,
  on: (row) => (row.switchedOn ? 'yes' : 'no'),
  status: (row) => row.status,
}
export const substanceRuleTest = (asks: ReadonlyMap<string, Ask>): ((row: SubstanceRuleBarRow) => boolean) => rowTest<typeof SUBSTANCE_RULE_FILTERS, SubstanceRuleBarRow>(SUBSTANCE_RULE_FILTERS, asks, SUBSTANCE_RULE_VALUES, '')

/** The test plan rules. `materialKind`: the rule's kind, or the kind of its one material. */
export const TEST_PLAN_FILTERS = listFilters({
  list: 'compliance.tests.plans',
  fields: [
    { key: 'test', kind: 'choice', values: SUBSTANCE_TESTS },
    { key: 'materialKind', kind: 'choice', values: RULE_MATERIAL_KINDS },
    { key: 'material', kind: 'choice' },
    { key: 'frequency', kind: 'choice', values: TEST_FREQUENCIES },
    { key: 'on', kind: 'choice', values: YES_NO },
    { key: 'status', kind: 'choice', values: PLAN_STATUSES },
  ],
})

export interface TestPlanBarRow {
  readonly test: string
  readonly itemKind: string | null
  readonly item: { readonly id: string; readonly kind: string } | null
  readonly frequency: string
  readonly switchedOn: boolean
  readonly status: string
}
const TEST_PLAN_VALUES: RowValues<typeof TEST_PLAN_FILTERS, TestPlanBarRow> = {
  test: (row) => row.test,
  materialKind: (row) => row.item?.kind ?? row.itemKind,
  material: (row) => row.item?.id,
  frequency: (row) => row.frequency,
  on: (row) => (row.switchedOn ? 'yes' : 'no'),
  status: (row) => row.status,
}
export const testPlanTest = (asks: ReadonlyMap<string, Ask>): ((row: TestPlanBarRow) => boolean) => rowTest<typeof TEST_PLAN_FILTERS, TestPlanBarRow>(TEST_PLAN_FILTERS, asks, TEST_PLAN_VALUES, '')

/** The declarations asked of suppliers. `status`: as the list shows it (expired and "ask again" are worked out); `due` late: past its day and the supplier has not answered. */
export const ASKED_DECLARATION_FILTERS = listFilters({
  list: 'compliance.tests.declarations',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: DECLARATION_KINDS },
    { key: 'status', kind: 'choice', values: SHOWN_STATUSES },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
  ],
})

export const PROFILE_STATES = ['INCOMPLETE', 'COMPLETE', 'BLOCKED', 'NONE'] as const
/** The material profiles. `state` NONE: never evaluated; `country`: the country of origin its profile says. */
export const MATERIAL_PROFILE_FILTERS = listFilters({
  list: 'compliance.tests.profiles',
  fields: [
    { key: 'materialKind', kind: 'choice', values: RULE_MATERIAL_KINDS },
    { key: 'state', kind: 'choice', values: PROFILE_STATES },
    { key: 'supplier', kind: 'choice' },
    { key: 'country', kind: 'choice', codes: true },
  ],
})

// ---- the PPE register --------------------------------------------------------------------------------------------------------

/** Compliance › PPE register & recalls. `source`: the record that opened the entry (NONE: added by hand); `reported`: the day it was received or found. */
export const REGISTER_FILTERS = listFilters({
  list: 'compliance.register',
  fields: [
    { key: 'kind', kind: 'choice', values: REGISTER_KINDS },
    { key: 'product', kind: 'choice' },
    { key: 'risk', kind: 'choice', values: REGISTER_RISKS },
    { key: 'status', kind: 'choice', values: REGISTER_STATUSES },
    { key: 'source', kind: 'choice', values: ['NONE', ...REGISTER_SOURCE_TYPES] },
    { key: 'reported', kind: 'day', words: PAST },
  ],
})

// ---- product-safety reports and the accident log -------------------------------------------------------------------------------

/**
 * Product-safety reports. `owner`: the quality person who follows the report up; `filed`: it has its entry in the PPE register;
 * `received`: the day it reached us. Never the reporter, what happened or an injury: the list has none of them.
 */
export const SAFETY_REPORT_FILTERS = listFilters({
  list: 'compliance.safety-reports',
  fields: [
    { key: 'source', kind: 'choice', values: SAFETY_SOURCES },
    { key: 'customer', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'status', kind: 'choice', values: REPORT_STATUSES },
    { key: 'owner', kind: 'choice' },
    { key: 'filed', kind: 'choice', values: YES_NO },
    { key: 'received', kind: 'day', words: PAST },
  ],
})

/** The accident log: what the newest revision of each accident says. `outcome` is the coarse one the log shows, never the injury; `told`: the authority was told. */
export const ACCIDENT_LOG_FILTERS = listFilters({
  list: 'compliance.accident-log',
  fields: [
    { key: 'outcome', kind: 'choice', values: ACCIDENT_OUTCOMES },
    { key: 'told', kind: 'choice', values: YES_NO },
    { key: 'product', kind: 'choice' },
    { key: 'date', kind: 'day', words: PAST },
  ],
})
interface AccidentBarRow {
  readonly outcome: string
  readonly told: boolean
  readonly styleId: string | null
  readonly occurredOn: string
}
const ACCIDENT_VALUES: RowValues<typeof ACCIDENT_LOG_FILTERS, AccidentBarRow> = { outcome: (row) => row.outcome, told: (row) => (row.told ? 'yes' : 'no'), product: (row) => row.styleId, date: (row) => row.occurredOn }
export const accidentTest = (asks: ReadonlyMap<string, Ask>, today: string): ((row: AccidentBarRow) => boolean) => rowTest<typeof ACCIDENT_LOG_FILTERS, AccidentBarRow>(ACCIDENT_LOG_FILTERS, asks, ACCIDENT_VALUES, today)

// ---- the status board ------------------------------------------------------------------------------------------------------------

/** Cr VI evidence belongs to lots, never to a style × market cell: the board has no such row to show (the page says where the lots are). */
const BOARD_GAPS = GAP_TYPES.filter((gap) => gap !== 'crVi')

/**
 * Style × market. `market` picks the columns; `gap`: a cell with something missing or expiring of that type; `status`: the row over the
 * markets shown (`boardRowMeets`). It narrows the whole board: its tiles and "Needs action" too.
 */
export const STATUS_BOARD_FILTERS = listFilters({
  list: 'compliance.status',
  fields: [
    { key: 'market', kind: 'choice', codes: true },
    { key: 'brand', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'gap', kind: 'choice', values: BOARD_GAPS },
    { key: 'status', kind: 'choice', values: BOARD_STATUSES },
  ],
})

/** Gate refusals. `state`: what became of it (OVERRIDE: the row is an override itself). No person: a refusal names nobody. */
export const GATE_FEED_FILTERS = listFilters({
  list: 'compliance.status.refusals',
  fields: [
    { key: 'gate', kind: 'choice', values: COMPLIANCE_GATES },
    { key: 'state', kind: 'choice', values: ['BLOCKED', 'CLEARED', 'OVERRIDDEN', 'OVERRIDE'] },
    { key: 'product', kind: 'choice' },
    { key: 'market', kind: 'choice', codes: true },
  ],
})

// ---- sustainability claims --------------------------------------------------------------------------------------------------------

/** Sourcing & claims. `state`: what a claim reads as today (BLOCKED: approved, its evidence no longer holds); `validUntil` late: past its last valid day and not withdrawn. */
export const SUSTAINABILITY_CLAIM_FILTERS = listFilters({
  list: 'compliance.sourcing',
  fields: [
    { key: 'kind', kind: 'choice', values: CLAIM_KINDS },
    { key: 'scope', kind: 'choice', values: CLAIM_SCOPES },
    { key: 'product', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'state', kind: 'choice', values: CLAIM_STATES },
    { key: 'validUntil', kind: 'day', words: DEADLINE },
  ],
})
