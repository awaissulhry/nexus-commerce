import { stopsThePrint } from '@nexus/factory-domain/production/print-start/checks'
import { materialSaidOf } from '@nexus/factory-domain/production/print-start/material'
import type { Order } from '../../api'
import type { MaterialsRead, PrintPreview } from '../print/api'
import { isMeasured } from '../print/model'

/**
 * "Before it can print", pure: what an order still lacks for the floor and who solves it, said on the order's page before anybody opens the print
 * window. The checks are the print's own (one rule); here each gets the people whose job it is. A price that comes later never stops the print:
 * it stands last, as a thing to know.
 */
export const SOLVERS = ['WAREHOUSE', 'COMPLIANCE', 'PRODUCTS', 'PRODUCTION', 'FINANCE', 'QUALITY', 'OFFICE', 'SALES', 'DECIDER'] as const
export type Solver = (typeof SOLVERS)[number]

export interface MissingRow {
  readonly code: string
  readonly solver: Solver
  /** It stops the print; false: the print warns, or it can come later. */
  readonly stops: boolean
  readonly problem: PrintPreview['problems'][number] | null
  /** What is meant, by name, once a read says it (the materials that are short, the certificates that are missing). */
  readonly names: readonly string[]
  readonly count: number
  /** The products it is about, each once: the same thing of several products is one row. */
  readonly products: readonly NonNullable<PrintPreview['problems'][number]['product']>[]
}

const SOLVER: Readonly<Record<string, Solver>> = {
  MATERIAL: 'WAREHOUSE',
  CERTIFICATE: 'COMPLIANCE', CERTIFICATE_LATER: 'COMPLIANCE', CERTIFICATE_CHECK: 'COMPLIANCE', COMPLIANCE_GATE: 'COMPLIANCE', LABEL_TEMPLATE: 'COMPLIANCE', NO_LABEL: 'COMPLIANCE', LABEL_RETIRED: 'COMPLIANCE', LABEL_ROOM: 'COMPLIANCE',
  CREDIT_HOLD: 'FINANCE', CREDIT_WARN: 'FINANCE',
  HOLDS: 'QUALITY',
  SHEET_KEPT_BACK: 'SALES',
  PRICE_YES_WAITS: 'DECIDER', PRICE_YES_NO: 'FINANCE',
  WORK_CENTRES: 'PRODUCTION', NO_WORK_CENTRE: 'PRODUCTION', MAKING_SITE: 'PRODUCTION', MAKING_SITE_INACTIVE: 'PRODUCTION', BASKETS: 'PRODUCTION',
  CUSTOMER_ASKS: 'OFFICE', DESIGN_NO: 'OFFICE', DRAWING_NOT_PRINTED: 'OFFICE', PAGE_BEFORE: 'OFFICE', NO_PAGE: 'OFFICE', DESIGN_WAITS: 'OFFICE', DESIGN_BEFORE: 'OFFICE', MADE_FOR: 'OFFICE', SIZES_TO_FOLLOW: 'OFFICE', FIRST_YES_WAITS: 'OFFICE', REST_WITHOUT_YES: 'OFFICE', MEASUREMENTS: 'OFFICE', NO_START_SIZE: 'OFFICE', MEASURES_NOT_COMPARED: 'OFFICE', NO_MEASURE_COMPARED: 'OFFICE', SAME_SIZE_TWICE: 'OFFICE', SEVERAL_TO_MEASURE: 'OFFICE', SEVERAL_SHEETS: 'OFFICE', BATCH_NUMBER: 'OFFICE', WORK_ORDER_SERIES: 'OFFICE',
}
export const solverOf = (code: string): Solver => SOLVER[code] ?? 'PRODUCTS'
/** A made-to-measure piece is no size of the product: its measures are looked for on the order. */
export const solverOfProblem = (problem: { readonly code: string; readonly params?: Readonly<Record<string, string | number>> | undefined }): Solver => (isMeasured(problem) ? 'OFFICE' : problem.params?.noSteps ? 'PRODUCTS' : solverOf(problem.code))

/** Names that other reads bring: materials that are short, certificates that are missing. Absent: not read (yet), the count alone is said. */
export interface MissingNames {
  readonly materials?: readonly string[]
  readonly certificates?: readonly string[]
  /** false: the products have no released list of materials — nobody can say what is short, so never "nothing is missing". */
  readonly planned?: boolean
  /** false: this person does not hear of a price that is missing (hearsMoneyWaits; it stops no print). */
  readonly hearsWaits?: boolean
  /** How many materials the read of the stock names as short. */
  readonly short?: number
  /** Who solves them, once that read says it (goods that lie here and wait for their check are Quality's). */
  readonly materialSolver?: 'QUALITY' | 'WAREHOUSE'
}

export function missingRowsOf(preview: Pick<PrintPreview, 'state' | 'problems'> | null, lines: Pick<Order, 'lines'>['lines'], names: MissingNames = {}): MissingRow[] {
  const problems = preview && preview.state === 'READY' ? preview.problems : []
  const byCode = new Map<string, MissingRow>()
  for (const problem of problems) {
    // One row for a thing that is missing for several work orders or products; a problem with its own values (a line, a size) stays its own row.
    const key = problem.params ? `${problem.code}|${JSON.stringify(problem.params)}` : `${problem.code}|`
    const now = byCode.get(key)
    const named = problem.code === 'MATERIAL' ? names.materials : problem.code === 'CERTIFICATE' ? names.certificates : undefined
    const product = problem.code === 'MATERIAL' ? undefined : problem.product
    const products = [...(now?.products ?? []), ...(product && !now?.products.some((one) => one.id === product.id) ? [product] : [])]
    byCode.set(key, now ? { ...now, count: now.count + 1, products } : { code: problem.code, solver: problem.code === 'MATERIAL' ? (names.materialSolver ?? solverOfProblem(problem)) : solverOfProblem(problem), stops: stopsThePrint(problem), problem, names: named ?? [], count: 1, products })
  }
  // One sentence about the material (factory-domain print-start/material): what is short by name, that something is, or that there is no list.
  const material = materialSaidOf({ codes: problems.map((problem) => problem.code), missing: names.short ?? null, planned: names.planned ?? null })
  if (material?.kind === 'SHORT' && !problems.some((problem) => problem.code === 'MATERIAL')) byCode.set('MATERIAL|', { code: 'MATERIAL', solver: names.materialSolver ?? 'WAREHOUSE', stops: false, problem: null, names: [], count: material.count, products: [] })
  if (material?.kind === 'NO_LIST') byCode.set('NO_MATERIAL_LIST', { code: 'NO_MATERIAL_LIST', solver: 'PRODUCTS', stops: false, problem: null, names: [], count: 1, products: [] })
  const open = lines.filter((line) => line.priceToFollow === true && !line.closedShort)
  const price: MissingRow[] = names.hearsWaits !== false && open.length > 0 ? [{ code: 'PRICE', solver: 'FINANCE', stops: false, problem: null, names: open.map((line) => String(line.seq)), count: open.length, products: [] }] : []
  // The customer's wish is read first.
  const place = (row: MissingRow): number => (row.code === 'CUSTOMER_ASKS' ? 0 : row.stops ? 1 : 2)
  return [...[...byCode.values()].sort((a, b) => place(a) - place(b)), ...price]
}

/** The page's one answer to "can it print": the list, whether it is whole, and how many of its points stop the print. */
export interface BeforePrint {
  readonly rows: readonly MissingRow[]
  readonly materials: MaterialsRead | null
  /** The checks are still read, or could not be: said, so a short list is never taken for the whole one. */
  readonly checks: 'reading' | 'failed' | 'read'
  readonly stops: number
  /** The pages of a check this person may open; absent: none. */
  readonly doors?: CheckDoors
}
/** The print is this person's next step: nothing stops it, as far as the checks say. */
export const printIsNext = (before: Pick<BeforePrint, 'checks' | 'stops'> | null | undefined): boolean => !before || (before.stops === 0 && before.checks !== 'reading')

/** Only before the first print of a confirmed order. */
export const saysWhatIsMissing = (order: Pick<Order, 'status' | 'chain'>): boolean => order.status === 'CONFIRMED' && !order.chain.printedAt

/** Where the solver works, under the company's prefix; null: on this page. */
export const SOLVER_HREF: Readonly<Record<Solver, string | null>> = { WAREHOUSE: '/warehouse', COMPLIANCE: '/compliance', PRODUCTS: '/products', PRODUCTION: '/production', FINANCE: '/finance', SALES: null, QUALITY: '/quality/holds', DECIDER: '/home/approvals', OFFICE: null }

/** Which pages of a check this person may open: the lots, the inspections. Who prints often may open neither. */
export interface CheckDoors {
  readonly lots: boolean
  readonly inspections: boolean
}
export const NO_DOORS: CheckDoors = Object.freeze({ lots: false, inspections: false })
export const checkDoorsOf = (permissions: readonly string[]): CheckDoors => ({ lots: permissions.includes('quality.lots.view'), inspections: permissions.includes('quality.inspections.view') })
/** Where goods that wait are checked: their lot, the lots in quarantine when they are several, the inspections when they have no lot; null: not this person's page. */
export function checkHrefOf(rows: readonly { readonly waitsIn: readonly string[] }[], doors: CheckDoors): string | null {
  const lots = [...new Set(rows.flatMap((row) => row.waitsIn))]
  if (lots.length === 0) return doors.inspections ? '/quality/inspections' : null
  if (!doors.lots) return null
  return lots.length === 1 ? `/compliance/tests/${encodeURIComponent(lots[0]!)}` : '/compliance/tests?view=quarantine'
}

/**
 * The very page where a point is solved: the product's own tab for what a product lacks (its certificate, its list, its way), else the solver's
 * pages. Putting it into use and its label are one press each in "What is still open", on the product's first tab.
 */
export function solverHrefOf(problem: { readonly code: string; readonly product?: { readonly id: string } | undefined; readonly params?: Readonly<Record<string, string | number>> | undefined }): string | null {
  if (problem.code === 'CUSTOMER_ASKS') return problem.params?.orderId === undefined ? null : `/sales/orders/${encodeURIComponent(String(problem.params.orderId))}?tab=changes&open=${encodeURIComponent(String(problem.params.requestId ?? ''))}`
  // What a new version changes of its certificate is decided on the certificate's page, below its renewals.
  if (problem.code === 'CERTIFICATE_CHECK' && problem.params?.certificateId !== undefined) return `/compliance/certificates/${encodeURIComponent(String(problem.params.certificateId))}?tab=renewals`
  const solver = solverOfProblem(problem)
  if (problem.product && (solver === 'COMPLIANCE' || solver === 'PRODUCTS')) return `/products/styles/${encodeURIComponent(problem.product.id)}?tab=${PRODUCT_TAB[problem.code] ?? (solver === 'COMPLIANCE' ? 'compliance' : 'overview')}`
  return SOLVER_HREF[solver]
}
const PRODUCT_TAB: Readonly<Record<string, string>> = { BOM: 'bom', BOM_GAP: 'bom', NO_LINES: 'bom', NO_LEATHER: 'bom', COLOUR_MISSING: 'bom', QUANTITY_NOT_POSITIVE: 'bom', SIZE_QUANTITY_MISSING: 'bom', NO_STEPS: 'routing', MINUTES_NOT_POSITIVE: 'routing', REVISION: 'overview', REVISION_DRAFT: 'overview', PRODUCT_RELEASE: 'overview', NO_LABEL: 'overview', SIZE_RANGE: 'sizes', RELEASE_SCOPE: 'versions' }
