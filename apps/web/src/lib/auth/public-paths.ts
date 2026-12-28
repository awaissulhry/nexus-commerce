/**
 * Routes reachable without a session — the ONE list. Keep in sync with the API manifest's PUBLIC set
 * + the auth pages.
 *
 * No React: the client auth guard (AuthProvider, PageGuard) and the profile routing
 * (lib/workspaces/paths → proxy.ts) both read it. A page reachable without a session can never need a
 * business profile, so paths.ts treats every entry here as profile-free. 2026-09-16: the two lived
 * apart, `/settings/channels/ebay-callback` was only in this one, and turning profiles on sent eBay's
 * return (code + state) to the profile picker — no eBay account could be connected.
 */
import { isOutsidePage } from './outsidePages'

export const PUBLIC_PREFIXES: readonly string[] = [
  '/login',
  '/403',
  '/accept-invite',
  '/accept-workspace-invite',
  '/reset-password',
  '/forgot-password',
  '/confirm-email',
  '/r/',
  '/po/',
  '/track/',
  '/unsubscribed',
  // A report shared with a link: whoever gets it has no account. The page asks one thing, the report of that token, and the API answers that alone
  // without a login (permissions-manifest). With the slash at the end: no other page of `/shared` opens by this line.
  '/shared/report/',
  '/settings/channels/ebay-callback',
  // MCP.5 — connecting Claude: the page carries Claude's whole request in its query, and a guard that
  // bounced a signed-out visitor to login would drop it. The page signs in with the full query itself.
  '/oauth/',
]

/** Also the pages for people outside without their number or key (`/track`): they say that the link does not work, never "sign in". */
export function isPublicPath(path: string): boolean {
  return PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(p)) || isOutsidePage(path)
}
