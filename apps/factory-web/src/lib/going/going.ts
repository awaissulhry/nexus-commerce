/**
 * A person pressed something that opens another page (a link, a tab, a row of a list): what the page shows until the next one stands here. Without it the
 * old page stands still until the answer is here: half a second on a phone's line, and as long as it takes without one; it looks as if nobody had heard.
 *
 *   at once            a line at the top moves, and what was pressed stands back (GOING on it)
 *   after WORDS_MS     words beside it: "Opening…"
 *   without a network  the words say so at once, and that the page opens by itself when the network is back (Next waits: experimental.useOffline)
 *   on the floor       the line alone: there the app takes a move back that does not come, and says why, with the number to call (floor/moves.ts)
 *
 * It begins with the router's own request for a page (lib/router-guard), so every way to a page has it. Only after a press of the person: a page that reads
 * itself anew says nothing. It ends when the address changed and something of the new page stands here (its program may still be on the way), or
 * SETTLE_MS after the answer began (it led back to this page), or after GIVE_UP_MS; without a network it waits as long as Next does.
 *
 * Pure: the document's half is in Going.tsx.
 */
export const PRESS_MS = 1_000
export const WORDS_MS = 1_200
/** From the beginning of the answer to the page that stands: longer only when the address stays the same. */
export const SETTLE_MS = 10_000
export const GIVE_UP_MS = 60_000

export type Going =
  | { readonly kind: 'here' }
  | { readonly kind: 'going'; readonly from: string; readonly to: string; readonly since: number; readonly answeredAt: number | null }

export const HERE: Going = { kind: 'here' }

/** The router asks for the page `to`. `pressedAt`: the last press or key of the person. The page that stands, read anew, is no way to another one. */
export function goes(now: Going, asked: { readonly at: number; readonly address: string; readonly to: string; readonly pressedAt: number | null }): Going {
  if (asked.to === asked.address || asked.pressedAt === null || asked.at - asked.pressedAt > PRESS_MS) return now
  return { kind: 'going', from: asked.address, to: asked.to, since: asked.at, answeredAt: null }
}

/** `to`: whose answer it is. The person may have pressed another page meanwhile. */
export const answered = (now: Going, to: string, at: number): Going => (now.kind === 'going' && now.to === to ? { ...now, answeredAt: at } : now)

/** Looked at while something is on its way: is the page here? */
export function arrived(now: Going, seen: { readonly at: number; readonly address: string; /** Something of the page is drawn. */ readonly stands: boolean; readonly online: boolean }): Going {
  if (now.kind === 'here') return now
  if (seen.address !== now.from && seen.stands) return HERE
  // Its time begins when the network is back: then Next asks again.
  if (!seen.online && now.answeredAt === null) return { ...now, since: seen.at }
  if (seen.at - now.since >= GIVE_UP_MS) return HERE
  return now.answeredAt !== null && seen.at - now.answeredAt >= SETTLE_MS ? HERE : now
}

/** What the line says beside itself. */
export function wordsFor(now: Going, seen: { readonly at: number; readonly online: boolean; readonly floor: boolean }): 'none' | 'opening' | 'offline' {
  if (now.kind === 'here' || seen.floor) return 'none'
  if (!seen.online && now.answeredAt === null) return 'offline'
  return seen.at - now.since >= WORDS_MS ? 'opening' : 'none'
}
