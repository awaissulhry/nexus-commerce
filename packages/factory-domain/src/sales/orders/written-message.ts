/**
 * N32 (owner round 2026-12-17, Session 3 PR 2): what the customer wrote when it sent the order — the message card at the top of both
 * order pages, and its first words on the lists. Pure; the words rule is the web card's (apps/factory-web/src/lib/order-draft/written.ts
 * textCardOf): the mail's subject, its text, the lines in the customer's own words, its files.
 */

/** A list row's first words: about this many characters, on one line. */
export const SNIPPET_MAX = 120

/** The message on one line, cut at a word ("… "); null: nothing written. */
export function snippetOf(text: string | null | undefined, max: number = SNIPPET_MAX): string | null {
  const line = (text ?? '').replace(/\s+/gu, ' ').trim()
  if (line === '') return null
  const letters = [...line]
  if (letters.length <= max) return line
  const cut = letters.slice(0, max - 1).join('')
  const space = cut.lastIndexOf(' ')
  // A word longer than half the snippet is cut inside (a link, a code): never a nearly empty snippet.
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:–-]+$/u, '')}…`
}

export interface WrittenFacts {
  readonly subject: string | null
  readonly note: string | null
  readonly lines: readonly { readonly seq: number; readonly kind: string; readonly description: string | null }[]
  /** Whether the message came with a file the reader may see by name. */
  readonly hasFiles: boolean
}

export interface WrittenMessage {
  readonly subject: string | null
  readonly text: string | null
  /** The lines in the customer's own words: their number and words. */
  readonly lines: readonly { readonly seq: number; readonly words: string }[]
}

/** The message; null when the order was typed from the catalogue with nothing written and no file (no card). */
export function writtenMessageOf(facts: WrittenFacts): WrittenMessage | null {
  const text = facts.note?.trim() || null
  const lines = facts.lines.flatMap((line) => (line.kind === 'DESCRIBED' && line.description?.trim() ? [{ seq: line.seq, words: line.description.trim() }] : []))
  if (text === null && lines.length === 0 && !facts.hasFiles) return null
  return { subject: facts.subject?.trim() || null, text, lines }
}
