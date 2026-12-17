import { CERTIFICATE_KINDS, certificateKindOf } from '../../../compliance/certificates-depth/bodies'
import { CERTIFICATE_STATUSES } from '../../../compliance/certificates/rules'
import { COVERAGE_KINDS } from '../../../compliance/declarations/coverage'
import { LABEL_KINDS, LABEL_TEMPLATE_STATUSES } from '../../../compliance/labels/rules'
import { CR_VI_STATUSES } from '../../../planning/usable'
import { ASSESSMENT_STATUSES, TECHNICAL_FILE_STATUSES } from '../../../compliance/techfiles/rules'
import { DEADLINE_ALWAYS, listFilters, PAST, rowTest, type Ask, type RowValues } from '../spec'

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
