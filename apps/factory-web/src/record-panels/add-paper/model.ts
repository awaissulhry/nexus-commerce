import type { DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import { isApiError } from '../../lib/api/errors'
import type { PapersToAdd } from './api'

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

/** What the server said no to: its own words, where the person looks; without any, this app's. */
export const refusalWords = (error: unknown): { readonly key: string; readonly words: string | null } =>
  !isApiError(error) ? { key: 'problem.failed', words: null } : error.kind === 'forbidden' ? { key: 'problem.forbidden', words: null } : error.kind === 'unavailable' ? { key: 'problem.offline', words: null } : { key: 'problem.refused', words: error.message }

/** The page where a draft is written; it opens nothing by itself. */
export const draftHref = (prefix: string, styleId: string, kind: DocumentKind): string => `${prefix}/compliance/declarations?new=1&style=${encodeURIComponent(styleId)}&newKind=${kind}`
