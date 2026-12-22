import type { DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import { isApiError, issuePath } from '../../lib/api/errors'
import type { PapersToAdd, WentOut } from './api'

/**
 * "Add the paper…" where the work stopped for one (Quality check, the declarations page): what the window asks and when it can go. Pure.
 */
export const ADD_PAPER_NS = 'add-paper'
export const mayAddPaper = (permissions: readonly string[]): boolean => permissions.includes('compliance.declarations.manage') && permissions.includes('files.upload')

/** One place for a PDF: a paper in one language. `choices`: no language is asked by name, so it is chosen here (the likely one stands there). */
export interface Slot {
  readonly key: string
  readonly kind: DocumentKind
  readonly language: string
  readonly choices: readonly string[]
}
export const slotsOf = (papers: PapersToAdd['papers'], picked: Readonly<Record<string, string>> = {}): Slot[] =>
  papers.flatMap((paper): Slot[] =>
    paper.needed.length > 0
      ? paper.needed.map((language) => ({ key: `${paper.kind}:${language}`, kind: paper.kind, language, choices: [] }))
      : [{ key: paper.kind, kind: paper.kind, language: picked[paper.kind] ?? paper.choices[0] ?? 'en', choices: paper.choices }],
  )

/** Why the button waits; null: it goes (with the papers that are there: one now and one later is fine). A paper counts at once, so each PDF is ticked as the signed one first. */
export const uploadHeld = (slots: readonly Slot[], files: Readonly<Record<string, unknown>>, signed: Readonly<Record<string, boolean>>, busy: boolean): 'busy' | 'noFile' | 'notSigned' | null => {
  if (busy) return 'busy'
  const chosen = slots.filter((slot) => files[slot.key])
  return chosen.length === 0 ? 'noFile' : chosen.every((slot) => signed[slot.key]) ? null : 'notSigned'
}

export const MAX_BYTES = 50 * 1024 * 1024
/** A file that is no PDF is said before anything is sent. */
export const fileProblem = (file: { readonly name: string; readonly type: string; readonly size: number }): 'notPdf' | 'tooBig' | 'empty' | null =>
  file.size === 0 ? 'empty' : file.size > MAX_BYTES ? 'tooBig' : file.type === 'application/pdf' || (file.type === '' && /\.pdf$/i.test(file.name)) ? null : 'notPdf'

export interface Refusal {
  readonly key: string
  readonly words: string | null
  /** The very same PDF is here as the other paper: one press says that it holds both. */
  readonly twin?: boolean
}
/** What the server said no to: its own words, where the person looks; without any, this app's. */
export const refusalWords = (error: unknown): Refusal =>
  !isApiError(error)
    ? { key: 'problem.failed', words: null }
    : error.kind === 'forbidden'
      ? { key: 'problem.forbidden', words: null }
      : error.kind === 'unavailable'
        ? { key: 'problem.offline', words: null }
        : { key: 'problem.refused', words: error.message, ...(error.issues.some((issue) => /sha256$/.test(issuePath(issue)) && /here already/.test(issue.message ?? '')) ? { twin: true } : {}) }

/** The other paper of the same language (or whose language is still to choose): one PDF may hold both. null: it is in, or nobody asks for it. */
export const otherOf = (slot: Slot, slots: readonly Slot[], done: Readonly<Record<string, unknown>>): Slot | null =>
  slots.find((other) => other.kind !== slot.kind && (other.language === slot.language || other.choices.includes(slot.language)) && !done[other.key]) ?? null

/** "SH-0012 (24 pieces), SH-0013 (3 pieces)" for the sentence about what left already; null: nothing did. */
export function wentOutWords(went: WentOut | null, t: (key: string, params?: Record<string, string | number>) => string): string | null {
  if (!went || went.shipments.length + went.others.shipments === 0) return null
  return [
    ...went.shipments.map((row) => t('wentOut.one', { number: row.number, count: row.pieces })),
    ...(went.others.shipments > 0 ? [t('wentOut.others', { count: went.others.shipments, pieces: went.others.pieces })] : []),
  ].join(', ')
}

/** The page where a draft is written; it opens nothing by itself. */
export const draftHref = (prefix: string, styleId: string, kind: DocumentKind): string => `${prefix}/compliance/declarations?new=1&style=${encodeURIComponent(styleId)}&newKind=${kind}`
