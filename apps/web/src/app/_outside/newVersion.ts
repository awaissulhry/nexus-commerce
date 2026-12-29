/**
 * A release takes the files of the old pages away. A page that was open before asks for one of them at the next window it opens, and the
 * browser says that a part of the program is not there. Drawing it again cannot help; loading the page again does.
 */
const GONE = /failed to load chunk|loading (?:css )?chunk .{0,80}failed|chunkloaderror|failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module/i
export const partIsGone = (error: { name?: string; message?: string }): boolean => GONE.test(`${error.name ?? ''} ${error.message ?? ''}`)

const KEY = 'nexus:loaded-again'
/** At most once a minute by itself: a part that is really missing must not load the page for ever. Where nothing can be noted, never. */
export function mayLoadAgain(now = Date.now()): boolean {
  try {
    if (now - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return false
    sessionStorage.setItem(KEY, String(now))
    return true
  } catch { return false }
}
