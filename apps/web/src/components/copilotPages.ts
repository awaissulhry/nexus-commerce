/**
 * Where "Ask AI" is, and how its button in the top bar talks to its panel. The panel is mounted once in the root layout,
 * the button once in the top bar: two trees, so they meet through a window event.
 */
import { WORKSPACES_ENABLED, isIdentityPath } from '@/lib/workspaces/paths'

export const OPEN_COPILOT_EVENT = 'nexus:toggle-copilot'
/** The top bar's button carries this mark; with it on the page nothing floats over the page. */
export const ASK_AI_MARK = 'data-ask-ai'

/** Public and sign-in pages: a tool for the people who work here, never for a buyer or a supplier. */
const EXCLUDED_PREFIXES = ['/track', '/unsubscribed', '/login', '/profiles', '/accept-invite', '/accept-workspace-invite', '/forgot-password', '/reset-password', '/confirm-email', '/po', '/r']

export const copilotOnPage = (pathname: string): boolean =>
  !(WORKSPACES_ENABLED && isIdentityPath(pathname)) && !EXCLUDED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
