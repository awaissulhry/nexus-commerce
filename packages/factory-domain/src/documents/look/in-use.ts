import type { Paper } from './papers'

/**
 * Which look dresses which paper (factory-db DocumentLook), pure. A look is put into use for everybody or for one customer, on
 * the papers it names, and may be stopped. A paper prints with the newest one in use of its customer that names it, else the
 * newest of everybody's; with none it is the paper as it was before there were looks. So nothing has to be switched off when a
 * new one comes into use, and stopping one brings the look before it back by itself.
 */
export interface LookVersion {
  readonly id: string
  readonly scope: 'EVERYBODY' | 'CUSTOMER' | 'PAPER'
  readonly partyId: string | null
  readonly revision: number
  readonly papers: readonly string[]
  /** ISO 8601 UTC; null: a draft. */
  readonly usedAt: string | null
  readonly stoppedAt: string | null
}

const counts = (look: LookVersion): boolean => look.usedAt !== null && look.stoppedAt === null
const newer = (a: LookVersion, b: LookVersion): number => (a.usedAt === b.usedAt ? b.revision - a.revision : a.usedAt! < b.usedAt! ? 1 : -1)

/** The look of a paper made for this customer now (null party: a paper for nobody named, a supplier's order); null: none. */
export function lookFor<T extends LookVersion>(looks: readonly T[], paper: Paper, partyId: string | null): T | null {
  const naming = looks.filter((look) => counts(look) && look.papers.includes(paper)).sort(newer)
  return (partyId === null ? undefined : naming.find((look) => look.scope === 'CUSTOMER' && look.partyId === partyId)) ?? naming.find((look) => look.scope === 'EVERYBODY') ?? null
}

/** The papers each look of one group of people (everybody's, or one customer's) dresses now, by the look's id; the newest first. */
export function inUse<T extends LookVersion>(looks: readonly T[], papers: readonly Paper[]): { readonly look: T; readonly papers: Paper[] }[] {
  const own = looks.filter((look) => counts(look) && look.scope !== 'PAPER').sort(newer)
  const dressed = new Map<T, Paper[]>()
  for (const paper of papers) {
    const look = own.find((candidate) => candidate.papers.includes(paper))
    if (look) dressed.set(look, [...(dressed.get(look) ?? []), paper])
  }
  return own.filter((look) => dressed.has(look)).map((look) => ({ look, papers: dressed.get(look)! }))
}

/** When a version stopped dressing its last paper: when it was stopped, or when newer ones took them all; null: it still does, or it is a draft. */
export function endOf<T extends LookVersion>(look: T, looks: readonly T[], papers: readonly Paper[]): string | null {
  if (look.usedAt === null) return null
  const later = looks.filter((other) => other.id !== look.id && other.usedAt !== null && other.scope === look.scope && other.partyId === look.partyId && newer(other, look) < 0 && (other.stoppedAt === null || other.stoppedAt > look.usedAt!))
  const ends = papers.filter((paper) => look.papers.includes(paper)).map((paper) => later.filter((other) => counts(other) && other.papers.includes(paper)).map((other) => other.usedAt!).sort()[0] ?? null)
  const taken = ends.some((end) => end === null) ? null : (ends.sort().at(-1) ?? null)
  if (look.stoppedAt === null) return taken
  return taken !== null && taken < look.stoppedAt ? taken : look.stoppedAt
}
