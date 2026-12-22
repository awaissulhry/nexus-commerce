import type { CompanyLegal, DocumentLogo } from '../model'
import type { PaperDesign } from './design'
import type { Paper } from './papers'

/**
 * The look a company's paper is made with, kept beside its legal data and never on it (as its templates are, documents/layouts.ts
 * attachLayoutTemplates): JSON, receipts and audit rows of the legal data stay as they were, and a company without looks prints
 * every paper as it always did. The API decides which look each paper gets (platform/documents companyLegalOf); composeDocument
 * reads the one of its paper.
 */
export interface AttachedLook {
  /** DocumentLook.id; null: a design that is no version yet (the designer's screen). */
  readonly id: string | null
  /** Its version number among the looks of the same people. */
  readonly revision: number
  readonly design: PaperDesign
  /** The company's own colour (its branding), for a design that names none; null: none. */
  readonly colour: string | null
  /** The company's logo for dark grounds, for a band of the look's colour. */
  readonly logoDark?: DocumentLogo | null
  /** Reads the bytes of the look's own pictures (stored files of the company) when the PDF is painted; null: not readable, left out. */
  readonly pictures?: (fileId: string) => Promise<Uint8Array | null>
}

export type LooksByPaper = Readonly<Partial<Record<Paper, AttachedLook>>>

const attached = new WeakMap<object, LooksByPaper>()

/** Gives a company's legal data the look of each paper (a paper without one prints as before). Returns the target. */
export function attachLooks<T extends CompanyLegal>(company: T, looks: LooksByPaper): T {
  if (Object.keys(looks).length > 0) attached.set(company, Object.freeze({ ...looks }))
  else attached.delete(company)
  return company
}

export const lookOf = (company: object, paper: Paper): AttachedLook | null => attached.get(company)?.[paper] ?? null

/** Whether the company's papers have any look at all. */
export const hasLooks = (company: object): boolean => attached.has(company)
