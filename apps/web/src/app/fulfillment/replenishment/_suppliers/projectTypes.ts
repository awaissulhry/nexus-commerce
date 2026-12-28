/** New products — what the server answers, and the words of steps, papers and samples. Money of a project is in euro. Pure. */
import type { Cents } from '../_buying/types'
import type { Tone } from '../_buying/buyingWords'
import type { ProjectTab } from './suppliersParams'

export type NextStep = 'add_factory' | 'type_quote' | 'choose_factory' | 'order_sample' | 'check_sample' | 'papers' | 'launch' | 'open_product' | 'go_on'
export interface ProjectRow {
  id: string; code: string; name: string; status: string; productType: string | null; targetCostCents?: Cents; targetLaunchDate: string | null; linkedProductId: string | null; supplier: { id: string; name: string } | null
  step: { stage: 1 | 2 | 3 | 4 | 5; now: string; tone: Tone; next: NextStep }
}
export interface Candidate { id: string; supplierId: string; quotedCostCents?: Cents; sampleStatus: string | null; isSelected: boolean; notes: string | null; supplier: { id: string; name: string; leadTimeDays: number; defaultCurrency: string | null } }
export interface ProjectFile { id: string; kind: string; url: string; filename: string | null; uploadedAt: string; caption: string | null; includeInPack: boolean; sizeBytes: number | null }
export interface Certification { id: string; type: string; status: string; required: boolean; certNumber: string | null; expiresAt: string | null; issuer: string | null }
export interface SizeChart { columns: string[]; rows: Array<{ size: string; values: string[] }>; tolerance?: string }
export interface Material { component: string; material: string; spec: string }
export interface Colour { name: string; pantone?: string; hex?: string }
export interface Project extends Omit<ProjectRow, 'step' | 'supplier'> {
  brief: string | null; specNotes: string | null; revision: number; sizeChart: SizeChart | null; materials: Material[] | null; colorways: Colour[] | null
  candidates: Candidate[]; attachments: ProjectFile[]; purchaseOrders: Array<{ id: string; poNumber: string; status: string; poKind: string; totalCents?: Cents }>; certifications: Certification[]
}
export const STAGES = ['Idea', 'Quotes', 'Sample', 'Tests', 'First order'] as const
/** The ONE button of a row: its words, and the tab where it is done. */
export const NEXT: Record<NextStep, { words: string; tab: ProjectTab }> = {
  add_factory: { words: 'Add a factory', tab: 'sourcing' }, type_quote: { words: 'Type the price', tab: 'sourcing' }, choose_factory: { words: 'Choose a factory', tab: 'sourcing' }, order_sample: { words: 'Order a sample', tab: 'sourcing' },
  check_sample: { words: 'Check the sample', tab: 'sourcing' }, papers: { words: 'Add the papers', tab: 'compliance' }, launch: { words: 'Make the product', tab: 'overview' }, open_product: { words: 'Open the product', tab: 'overview' }, go_on: { words: 'Go on', tab: 'overview' },
}
export const STATUSES: Array<[string, string]> = [['CONCEPT', 'Idea'], ['SOURCING', 'Looking for a factory'], ['QUOTING', 'Quotes'], ['SAMPLING', 'Sample'], ['PRE_PRODUCTION', 'Before production'], ['APPROVED', 'Approved'], ['ON_HOLD', 'On hold'], ['DROPPED', 'Dropped']]
export const SAMPLES: Array<[string, string]> = [['', 'No sample yet'], ['REQUESTED', 'Asked for'], ['RECEIVED', 'It is here'], ['APPROVED', 'Good'], ['REJECTED', 'Not good']]
export const FILE_KINDS: Array<[string, string]> = [['TECH_PACK', 'Technical drawing'], ['REFERENCE', 'Picture to follow'], ['MEASUREMENT', 'Measures'], ['SAMPLE_PHOTO', 'Photo of the sample'], ['OTHER', 'Other']]
export const PAPERS: Array<[string, string]> = [['CE', 'CE'], ['ECE_22_06', 'ECE 22.06 (helmets)'], ['EN_13594', 'EN 13594 (gloves)'], ['EN_1621', 'EN 1621 (protectors)'], ['GPSR', 'GPSR (product safety)'], ['OTHER', 'Another paper']]
export const PAPER_STATES: Array<[string, string, Tone]> = [['PENDING', 'Missing', 'warning'], ['IN_PROGRESS', 'On the way', 'info'], ['APPROVED', 'Here and good', 'success'], ['REJECTED', 'Refused', 'danger']]
export const paperName = (type: string) => PAPERS.find(([k]) => k === type)?.[1] ?? type.replace(/_/g, ' ')
export const SIZE_STARTS: Array<[string, string[]]> = [['XS to XXL', ['XS', 'S', 'M', 'L', 'XL', 'XXL']], ['44 to 60', ['44', '46', '48', '50', '52', '54', '56', '58', '60']], ['S to XXL', ['S', 'M', 'L', 'XL', 'XXL']]]
export const isImage = (f: Pick<ProjectFile, 'filename' | 'url'>) => /\.(jpe?g|png|webp|gif|bmp)($|\?)/i.test(f.filename ?? f.url)
/** An empty row at the end is not saved. */
export const fullRows = <T extends object>(rows: readonly T[]) => rows.filter((r) => Object.entries(r).some(([k, v]) => k !== 'hex' && typeof v === 'string' && v.trim()))
/** Which factory is cheapest, quickest, or over the target. Prices are compared only when at least two are known. */
export function compareFactories(candidates: readonly Candidate[], targetCents: Cents): Map<string, string[]> {
  const prices = candidates.flatMap((c) => (typeof c.quotedCostCents === 'number' ? [c.quotedCostCents] : []))
  const days = candidates.map((c) => c.supplier.leadTimeDays)
  return new Map(candidates.map((c) => [c.id, [
    ...(prices.length > 1 && c.quotedCostCents === Math.min(...prices) ? ['Cheapest'] : []), ...(candidates.length > 1 && c.supplier.leadTimeDays === Math.min(...days) ? ['Quickest'] : []),
    ...(typeof targetCents === 'number' && typeof c.quotedCostCents === 'number' && c.quotedCostCents > targetCents ? ['Over the target'] : []),
  ]]))
}
