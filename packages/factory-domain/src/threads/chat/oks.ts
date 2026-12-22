/**
 * One tap under a message: "OK" (I read it, it is all right) or "Later" (I read it, I do it later). One for each person; the same tap takes it back.
 * Never a yes to a design or a price.
 */
export const OK_WORDS = ['OK', 'LATER'] as const
export type OkWord = (typeof OK_WORDS)[number]

/** What the tap does: the same word again takes it back; another word takes its place. */
export const okAfter = (now: OkWord | null, tapped: OkWord): OkWord | null => (now === tapped ? null : tapped)

/** How a count of words reads after one person's tap (what their screen shows before the server answers). */
export function countsAfter(counts: { readonly ok: number; readonly later: number; readonly mine: OkWord | null }, word: OkWord | null): { ok: number; later: number; mine: OkWord | null } {
  const of = (which: OkWord, count: number) => Math.max(0, count - (counts.mine === which ? 1 : 0) + (word === which ? 1 : 0))
  return { ok: of('OK', counts.ok), later: of('LATER', counts.later), mine: word }
}
