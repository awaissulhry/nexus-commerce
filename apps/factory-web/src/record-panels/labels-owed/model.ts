import { REASON_MAX, REASON_MIN } from '@nexus/factory-domain/production/serials/rules'
import { isApiError, issuePath } from '../../lib/api/errors'
import type { OwedLine, OwedWait } from './api'
import { sized } from '../../lib/size'

/**
 * "2 garments have no label yet": print them now, or say that they have one from elsewhere, with a reason. The same lines on Quality check, on
 * the order, and wherever garments go on. Pure.
 */
export const LABELS_OWED_NS = 'labels-owed'

export const lineName = (line: Pick<OwedLine, 'workOrder' | 'style' | 'colourway' | 'size'>): string => [line.workOrder.number, line.style.name || line.style.code, `${line.colourway.name || line.colourway.code} ${sized(line.size)}`].join(' · ')

/** The labels that this reader can print in one press: the work orders, each once. */
export const printable = (lines: readonly OwedLine[]): { readonly count: number; readonly workOrders: readonly string[] } => {
  const own = lines.filter((line) => line.owed > 0 && line.may.print)
  return { count: own.reduce((sum, line) => sum + line.owed, 0), workOrders: [...new Set(own.map((line) => line.workOrder.id))] }
}

/** What the card is about: labels to print, labels to look at, or only what was said of them. */
export const titleOf = (lines: readonly OwedLine[]): 'title' | 'titleLook' | 'titleNone' | 'titleLooked' =>
  lines.some((line) => line.owed > 0) ? 'title' : lines.some((line) => line.toLook > 0) ? 'titleLook' : lines.some((line) => line.elsewhere.length > 0 || line.left > 0) ? 'titleNone' : 'titleLooked'

export const reasonHeld = (reason: string): boolean => reason.trim().length < REASON_MIN || reason.trim().length > REASON_MAX

/** Of how many garments "from elsewhere" is said first: those still here, else those that left. */
export const saidOf = (line: Pick<OwedLine, 'owed' | 'left'>): number => (line.owed > 0 ? line.owed : line.left)

/** How many lines stand on the card before "Show all": the company's list may be long. */
export const LINES_SHOWN = 5

/** "How many" as typed: a whole number from 1 to those without a label; else null. */
export function quantityOf(text: string, owed: number): number | null {
  const value = /^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : 0
  return value >= 1 && value <= owed ? value : null
}

export interface OwedRights {
  readonly printers: boolean
  readonly sizes: boolean
  readonly labels: boolean
  readonly certificates: boolean
  /** The records of measures of garments made to measure: write one, confirm one. */
  readonly personRecord: boolean
  readonly personReview: boolean
}
export const owedRightsOf = (permissions: readonly string[]): OwedRights => ({ printers: permissions.includes('print.manage'), sizes: permissions.includes('product.styles.manage'), labels: permissions.includes('compliance.labels.manage'), certificates: permissions.includes('compliance.certificates.manage'), personRecord: permissions.includes('sales.mtm.record') && permissions.includes('sales.measurements.view'), personReview: permissions.includes('sales.mtm.review') && permissions.includes('sales.measurements.view') })

/** Why a label does not print now: where it is put right, for who may (`do.<key>`); an order without a label has its own act on the line. */
export function wayOf(wait: OwedWait, styleId: string, prefix: string, may: OwedRights): { readonly key: string; readonly href: string } | null {
  const enc = encodeURIComponent
  switch (wait.label) {
    case 'NO_PRINTER':
      return may.printers ? { key: 'printerAdd', href: `${prefix}/admin/devices?mode=printers&new=printer` } : null
    case 'PRINTER_TOO_SMALL':
      return may.printers ? { key: 'printerChange', href: `${prefix}/admin/devices?mode=printers${wait.labelWhy?.printer ? `&change=${enc(wait.labelWhy.printer.id)}` : ''}` } : null
    case 'NO_MEASURES':
    case 'MEASURES_TO_CHECK':
      return may.sizes ? { key: 'sizes', href: `${prefix}/products/sizes${wait.labelWhy?.scaleId ? `/${enc(wait.labelWhy.scaleId)}` : ''}` } : null
    case 'PERSON_NO_POINT':
      return may.sizes ? { key: 'points', href: `${prefix}/products/sizes?view=templates` } : null
    case 'NO_PERSON_MEASURES':
    case 'PERSON_TO_CHECK':
    case 'PERSON_CHANGED': {
      // Without a record of measures there is nothing to open: the label goes on from elsewhere, with a reason.
      const review = wait.label === 'PERSON_TO_CHECK'
      return wait.labelWhy?.profileId && (review ? may.personReview : may.personRecord) ? { key: 'measures', href: `${prefix}/sales/made-to-measure/${enc(wait.labelWhy.profileId)}?do=${review ? 'review' : 'revision'}` } : null
    }
    case 'CERTIFICATE':
      return may.certificates ? { key: 'certificate', href: `${prefix}/compliance/certificates?view=changes` } : null
    case 'NO_TEMPLATE':
      return null
    default:
      return may.labels ? { key: 'label', href: `${prefix}/compliance/labels?new=1&style=${enc(styleId)}` } : null
  }
}

/** Why an act did not go (`problem.<key>`). */
export function problemOf(error: unknown): string {
  if (!isApiError(error)) return 'failed'
  if (error.kind === 'forbidden') return 'forbidden'
  // A hold of quality, or an order that prints no label any more.
  if (error.issues.some((issue) => issuePath(issue) === 'refusal/WORK_ORDER_NOT_OPEN')) return 'held'
  // Somebody else printed them, or said it, meanwhile: the lines are read again.
  return error.kind === 'conflict' || error.kind === 'not_found' ? 'changed' : 'failed'
}
