import type { Order } from '../../api'
import type { PrintPreview } from '../print/api'

/**
 * "Before it can print", pure: what an order still lacks for the floor and who solves it, said on the order's page before anybody opens the print
 * window. The checks are the print's own (one rule); here each gets the people whose job it is. A price that comes later never stops the print:
 * it stands last, as a thing to know.
 */
export const SOLVERS = ['WAREHOUSE', 'COMPLIANCE', 'PRODUCTS', 'PRODUCTION', 'FINANCE', 'QUALITY', 'OFFICE'] as const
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
}

const SOLVER: Readonly<Record<string, Solver>> = {
  MATERIAL: 'WAREHOUSE',
  CERTIFICATE: 'COMPLIANCE', COMPLIANCE_GATE: 'COMPLIANCE', LABEL_TEMPLATE: 'COMPLIANCE', NO_LABEL: 'COMPLIANCE', LABEL_RETIRED: 'COMPLIANCE',
  CREDIT_HOLD: 'FINANCE', CREDIT_WARN: 'FINANCE',
  HOLDS: 'QUALITY',
  WORK_CENTRES: 'PRODUCTION', NO_WORK_CENTRE: 'PRODUCTION', MAKING_SITE: 'PRODUCTION', MAKING_SITE_INACTIVE: 'PRODUCTION', BASKETS: 'PRODUCTION',
  SIZES_TO_FOLLOW: 'OFFICE', MEASUREMENTS: 'OFFICE', SAME_SIZE_TWICE: 'OFFICE', BATCH_NUMBER: 'OFFICE', WORK_ORDER_SERIES: 'OFFICE',
}
export const solverOf = (code: string): Solver => SOLVER[code] ?? 'PRODUCTS'

/** Names that other reads bring: materials that are short, certificates that are missing. Absent: not read (yet), the count alone is said. */
export interface MissingNames {
  readonly materials?: readonly string[]
  readonly certificates?: readonly string[]
  /** false: the products have no released list of materials — nobody can say what is short, so never "nothing is missing". */
  readonly planned?: boolean
}

export function missingRowsOf(preview: Pick<PrintPreview, 'state' | 'problems'> | null, lines: Pick<Order, 'lines'>['lines'], names: MissingNames = {}): MissingRow[] {
  const problems = preview && preview.state === 'READY' ? preview.problems : []
  const byCode = new Map<string, MissingRow>()
  for (const problem of problems) {
    // One row for a thing that is missing for several work orders; a problem with its own values (a line, a size) stays its own row.
    const key = problem.params ? `${problem.code}|${JSON.stringify(problem.params)}` : `${problem.code}|${problem.code === 'MATERIAL' ? '' : (problem.product?.id ?? '')}`
    const now = byCode.get(key)
    const named = problem.code === 'MATERIAL' ? names.materials : problem.code === 'CERTIFICATE' ? names.certificates : undefined
    byCode.set(key, now ? { ...now, count: now.count + 1 } : { code: problem.code, solver: solverOf(problem.code), stops: problem.class !== 'WARN', problem, names: named ?? [], count: 1 })
  }
  if (names.planned === false && !byCode.has('MATERIAL|')) byCode.set('NO_MATERIAL_LIST', { code: 'NO_MATERIAL_LIST', solver: 'PRODUCTS', stops: false, problem: null, names: [], count: 1 })
  const open = lines.filter((line) => line.priceToFollow === true && !line.closedShort)
  const price: MissingRow[] = open.length > 0 ? [{ code: 'PRICE', solver: 'FINANCE', stops: false, problem: null, names: open.map((line) => String(line.seq)), count: open.length }] : []
  return [...[...byCode.values()].sort((a, b) => Number(b.stops) - Number(a.stops)), ...price]
}

/** Only before the first print of a confirmed order. */
export const saysWhatIsMissing = (order: Pick<Order, 'status' | 'chain'>): boolean => order.status === 'CONFIRMED' && !order.chain.printedAt

/** Where the solver works, under the company's prefix; null: on this page. */
export const SOLVER_HREF: Readonly<Record<Solver, string | null>> = { WAREHOUSE: '/warehouse', COMPLIANCE: '/compliance', PRODUCTS: '/products', PRODUCTION: '/production', FINANCE: '/finance', QUALITY: '/quality/holds', OFFICE: null }

/** The very page where a point is solved: the product's own tab for what a product lacks (its certificate, its list, its way), else the solver's pages. */
export function solverHrefOf(problem: { readonly code: string; readonly product?: { readonly id: string } | undefined }): string | null {
  const solver = solverOf(problem.code)
  if (problem.product && (solver === 'COMPLIANCE' || solver === 'PRODUCTS')) return `/products/styles/${encodeURIComponent(problem.product.id)}?tab=${solver === 'COMPLIANCE' ? 'compliance' : (PRODUCT_TAB[problem.code] ?? 'overview')}`
  return SOLVER_HREF[solver]
}
const PRODUCT_TAB: Readonly<Record<string, string>> = { BOM: 'bom', BOM_GAP: 'bom', NO_LINES: 'bom', NO_LEATHER: 'bom', COLOUR_MISSING: 'bom', QUANTITY_NOT_POSITIVE: 'bom', SIZE_QUANTITY_MISSING: 'bom', NO_STEPS: 'routing', MINUTES_NOT_POSITIVE: 'routing', REVISION: 'versions', REVISION_DRAFT: 'versions', PRODUCT_RELEASE: 'versions', SIZE_RANGE: 'sizes', RELEASE_SCOPE: 'versions' }
