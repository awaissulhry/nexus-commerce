import type { AreaNav } from '@nexus/ui/patterns/shell/index'
import type { BackPlace } from '../../lib/record-frame/back'
import { portalPlace } from './nav/portal-nav'

/**
 * owr-b-57 (FINISH row 1, part 2; P nav.js:3-6 + ui.js:306-311; the Owner's round 15: "go back from anywhere") — the portal band's
 * Back goes to the portal page the person came from, with its tab (lib/record-frame/back.ts on this tab's own history, the portal's
 * prefix), on EVERY portal page that has a Back (the shell draws it; a page gives only its own place, `band.back`). Pure.
 *
 *   nothing before (a link from a mail, a new tab), or a page outside this portal  → the page's own Back, as before
 *   the page's own Back place (its list, Home)                                    → its own word, the tab kept
 *   a menu page (Orders, Production, Home…)                                       → the menu's word ("‹ Orders")
 *   anything else (another order, a product)                                      → "Back" (row 2 names these)
 */
export function portalBackOf(band: { readonly href: string; readonly label: string }, place: BackPlace | null, input: { readonly prefix: string; readonly nav: AreaNav; readonly word: string }): { href: string; label: string } {
  if (!place) return { href: band.href, label: band.label }
  const pathOf = (href: string) => new URL(href, 'http://portal.invalid').pathname.replace(/\/+$/, '') || '/'
  const path = pathOf(place.href)
  if (path === pathOf(band.href)) return { href: place.href, label: band.label }
  const rest = path.slice(input.prefix.length) || '/'
  const named = portalPlace(input.nav, rest)
  const own = (href: string | undefined) => href !== undefined && (href.replace(/\/+$/, '') || '/') === rest
  // owr-b-59 (row 2): the name the place gave itself (an order's "Your order 14", a menu label) first
  const label = place.name ?? (named?.item && own(named.item.href) ? named.item.label : named && own(named.area.href) ? named.area.label : input.word)
  return { href: place.href, label }
}
