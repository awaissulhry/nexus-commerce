import type { PaperAct } from '@nexus/factory-domain/compliance/missing/rules'
import { isApiError } from '../../../lib/api/errors'
import type { PaperTab } from '../_tabs/PaperTabs'
import type { Missing, Paper, Product } from './api'
import type { CertificateWindow } from './certificate'

/** Certificates & papers › Missing: what the page draws and what a person can do on it. */

export const NS = 'compliance-missing'
export const EVENTS = ['certificate.issued', 'certificate.changed', 'style.compliance_document_issued', 'style.compliance_document_replaced', 'order.status_changed', 'work_order.status_changed', 'task.changed', 'task.completed'] as const

export interface SignedDialog {
  readonly product: Product
  readonly paper: Paper
  readonly language: string
  readonly file: File | null
}

export interface MissingModel {
  /** The window of a new certificate could not be filled in, so it did not open. */
  readonly certificateUnread?: boolean
  readonly all: Missing | null
  readonly problem: string | null
  readonly prefix: string
  readonly tabs: readonly PaperTab[]
  /** `<style>|<paper>` of the press on its way. */
  readonly busy: string | null
  readonly dialog: SignedDialog | null
  /** A certificate being put in the register from its paper. */
  readonly certificate: CertificateWindow | null
  readonly dialogBusy: boolean
  readonly dialogProblem: string | null
}

export type MissingAction =
  | { readonly type: 'act'; readonly product: Product; readonly paper: Paper; readonly act: PaperAct }
  | { readonly type: 'dialog'; readonly dialog: SignedDialog }
  | { readonly type: 'send' }
  | { readonly type: 'certificate'; readonly window: CertificateWindow }
  | { readonly type: 'register' }
  | { readonly type: 'close' }
  | { readonly type: 'retry' }
  | { readonly type: 'certificateAgain' }
export type OnMissing = (action: MissingAction) => void

export const keyOf = (product: Pick<Product, 'style'>, paper: Pick<Paper, 'paper'>): string => `${product.style.id}|${paper.paper}`
export const countOf = (all: Pick<Missing, 'products'>): number => all.products.reduce((sum, product) => sum + product.papers.length, 0)

/** The languages a paper is made in: the ones still missing, the maker's own first; a product sold nowhere yet starts with Italian. */
export function languagesOf(paper: Pick<Paper, 'languages'>, home: string): string[] {
  const languages = paper.languages.length > 0 ? paper.languages : [home]
  return [...languages].sort((a, b) => Number(b === home) - Number(a === home) || a.localeCompare(b)).slice(0, 10)
}

/** Where the text of a sewn-in label is written (a certificate is added here, from its paper). */
export const LABELS = '/compliance/labels?new=1'

/** The first name of who is asked: "Ask Quinn…". */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name

const KNOWN = new Set(['NO_CERTIFICATE', 'NO_MAKER', 'NO_REVISION', 'PHRASE_MISSING', 'EXISTS', 'NOT_PPE', 'NOT_SAID'])
export function problemOf(error: unknown): string {
  if (!isApiError(error)) return 'problem.offline'
  for (const issue of error.issues) {
    const code = String((issue as { path?: unknown }).path ?? '').split('/').at(-1) ?? ''
    if (KNOWN.has(code)) return `problem.${code}`
  }
  if (error.kind === 'forbidden') return 'problem.mayNot'
  if (error.kind === 'unavailable') return 'problem.offline'
  return 'problem.failed'
}
