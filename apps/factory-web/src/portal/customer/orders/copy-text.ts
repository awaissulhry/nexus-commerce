/**
 * FR-3 (fix round 2026-12-21, R1 CUS-08 + found 1, 2) — what a copy to the clipboard did, said truly.
 *
 * The order page's "Copy tracking link" had ONE `.catch` for making the link and copying it, so a browser that refused the clipboard
 * got "The tracking link was not made", though it WAS made; and with no clipboard at all (`navigator.clipboard` undefined) optional
 * chaining ended the chain: nothing was said, and every try made one more link (soon "copied already"). The tracking number's Copy said
 * nothing when the copy failed either. Now the copy is its own step: `copied`, or `notCopied` (refused, or no clipboard) — then the page
 * shows the text itself ("Here it is: …"), so nothing has to be made again. Never throws.
 */

export type CopyOutcome = 'copied' | 'notCopied'

/** The one part of the browser's clipboard this reads (navigator.clipboard), so a test can hand its own. */
export interface ClipboardLike {
  writeText(text: string): Promise<void>
}

export async function tryCopy(text: string, clipboard: ClipboardLike | null | undefined): Promise<CopyOutcome> {
  if (!clipboard || typeof clipboard.writeText !== 'function') return 'notCopied'
  try {
    await clipboard.writeText(text)
    return 'copied'
  } catch {
    return 'notCopied'
  }
}

/** The browser's clipboard, or null (a server render, an insecure page, an old browser). */
export function browserClipboard(): ClipboardLike | null {
  return typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard : null
}
