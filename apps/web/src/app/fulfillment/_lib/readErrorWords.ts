/**
 * Outbound v2 — THE words of a failed read on every Outbound page (lead ruling R-V1, fix batch V, 2026-12-14). Pure:
 * Node tests import it. The part that draws them is `_ui/ReadError.tsx`.
 *
 *   Nothing shown yet  → DS EmptyState: "Could not read <thing>", the server's words, one "Try again"
 *   Data already shown → keep it; one warning Banner "Could not refresh <thing>", the server's words + when the shown
 *                        data was read, one "Try again"
 *   A count not read   → "—", never 0 (`countOrDash`)
 *   One error per failed read: a page with several reads that fail together shows ONE of these, not one per read.
 *
 * `<thing>` is a noun phrase with its article: "the ship queue", "the shipments", "the FBA proposals".
 */
import { whenInSentence, type WhenOptions } from './whenWords'

/** What a count reads when it could not be read. */
export const NOT_READ = '—'

/** "Could not read the ship queue". */
export function readFailedTitle(thing: string): string {
  return `Could not read ${thing.trim()}`
}

/** The server refused because of a missing right: `HTTP 403` of a polled list, `Access denied` of the gate, or a page's own words for it. Trying again does not help. */
export const isNoRight = (error: string | null | undefined): boolean => /^(HTTP 403|Access denied|Nexus answered 403)\b/.test(error?.trim() ?? '')
/** "You cannot see the ship queue". */
export const noRightTitle = (thing: string): string => `You cannot see ${thing.trim()}`
export const NO_RIGHT_WORDS = 'You do not have the right for this. Ask an owner of this business.'

/** "Could not refresh the ship queue". */
export function refreshFailedTitle(thing: string): string {
  return `Could not refresh ${thing.trim()}`
}

/** The server's own words: its `error`, else "Nexus answered 503." */
export function answerWords(status: number, body: unknown): string {
  const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : null
  return typeof error === 'string' && error.trim() ? error.trim() : `Nexus answered ${status}.`
}

/** Reads a refused answer's body (it may not be JSON) and words it. */
export async function readAnswerWords(res: Response): Promise<string> {
  return answerWords(res.status, await res.json().catch(() => null))
}

/** A thrown read (no answer at all, a bad body): its message, else "Nexus did not answer." */
export function thrownWords(e: unknown): string {
  return e instanceof Error && e.message.trim() ? e.message.trim() : 'Nexus did not answer.'
}

/** Under the refresh banner: "Nexus answered 503. What you see is from the last read (today 04:11)." */
export function refreshFailedWords(error: string, at: string | number | Date | null | undefined, opts: WhenOptions = {}): string {
  const e = error.trim()
  const lead = e ? (/[.!?…]$/.test(e) ? e : `${e}.`) : ''
  const when = at == null ? '' : whenInSentence(at, opts)
  const tail = when && when !== '—' ? `What you see is from the last read (${when}).` : 'What you see is from the last read.'
  return lead ? `${lead} ${tail}` : tail
}

/** A count: the number when read, "—" when its read failed or has not answered (`null`/`undefined`). */
export function countOrDash(n: number | null | undefined, failed = false): number | string {
  return failed || n == null || !Number.isFinite(n) ? NOT_READ : n
}

/** Which form a failed read takes: nothing on screen → `empty` (EmptyState), data shown → `banner`, no error → null. */
export function readErrorForm(error: string | null | undefined, shown: boolean): 'empty' | 'banner' | null {
  if (!error) return null
  return shown ? 'banner' : 'empty'
}
