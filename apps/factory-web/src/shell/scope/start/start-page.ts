import type { AreaNav } from '@nexus/ui/patterns/shell/index'
import { isWindowPage, navPages, OFFICE_PAGES } from '../../nav/office-nav'

/**
 * What an office entry opens for this person after sign-in (`/w/<company>`): Today (default), a page ("Start with this page" in the
 * person's menu) or a saved view of a list (My profile). Kept with the person (POST /auth/office/start-page, `session.startPage`), so
 * every computer of theirs begins there; before that it was a cookie of one computer (lib/session/scope-memory.ts `start`), read only
 * while the person has chosen nothing since. A saved view opens as its list's own link
 * (`<page>?savedView=<id>`, the list tools' Copy link). The entry opens it only while the person may still open that
 * page; anything else is Today, as before. The API checks the view itself when the list reads it.
 */

/** `viewId` null: the page as it is. */
export type StartChoice = { kind: 'today' } | { kind: 'view'; page: string; viewId: string | null }

export const SAVED_VIEW_TERM = 'savedView'
/** The page everybody begins with who chose none. */
export const TODAY = '/home/today'

/** The company-free address of a choice; null = Today (the entry's own first page). */
export function startAddressOf(choice: StartChoice): string | null {
  if (choice.kind === 'today') return null
  return choice.viewId === null ? choice.page : `${choice.page}?${SAVED_VIEW_TERM}=${encodeURIComponent(choice.viewId)}`
}

/** The choice an address stands for (nothing kept, or Today's own page: Today). */
export function startChoiceOf(address: string | null): StartChoice {
  if (!address) return { kind: 'today' }
  const [page, terms = ''] = address.split('?')
  const viewId = new URLSearchParams(terms).get(SAVED_VIEW_TERM)
  return page && page !== TODAY ? { kind: 'view', page, viewId } : { kind: 'today' }
}

/** The pages a start view may be on: the person's list pages (navigation rows that are built, never a window page). */
export function startPagesOf(nav: AreaNav, built: ReadonlySet<string> = OFFICE_PAGES): Array<{ href: string; label: string; area: string }> {
  return navPages(nav).filter((page) => built.has(page.href) && !isWindowPage(page.href))
}

/** The address the entry opens for this start page, or null (Today) when the person may no longer open its page. */
export function startPageFor(address: string | null, nav: AreaNav, built: ReadonlySet<string> = OFFICE_PAGES): string | null {
  const choice = startChoiceOf(address)
  if (choice.kind === 'today') return null
  return startPagesOf(nav, built).some((page) => page.href === choice.page) ? startAddressOf(choice) : null
}

/** Same choice? (the Save button is held until something changed). */
export function sameStart(a: StartChoice, b: StartChoice): boolean {
  return a.kind === b.kind && (a.kind === 'today' || (b.kind === 'view' && a.page === b.page && a.viewId === b.viewId))
}

/** What the person's menu says of the page they are on; null: this page is none to begin with (a window page, one outside their menu). */
export interface StartHere {
  /** The page to begin with, as the menu calls it (a record: the list it belongs to). */
  readonly page: string
  readonly label: string
  /** They begin here already. */
  readonly is: boolean
}
export function startHereOf(nav: AreaNav, page: string | null, start: string | null, built: ReadonlySet<string> = OFFICE_PAGES): StartHere | null {
  const own = page === null ? undefined : startPagesOf(nav, built).find((entry) => entry.href === page)
  if (!own) return null
  const choice = startChoiceOf(startPageFor(start, nav, built))
  return { page: own.href, label: own.label, is: choice.kind === 'today' ? own.href === TODAY : choice.page === own.href && choice.viewId === null }
}

/** The page the person begins with now, as the menu calls it. */
export function startLabelOf(nav: AreaNav, start: string | null, built: ReadonlySet<string> = OFFICE_PAGES): string {
  const choice = startChoiceOf(startPageFor(start, nav, built))
  const page = choice.kind === 'today' ? TODAY : choice.page
  return startPagesOf(nav, built).find((entry) => entry.href === page)?.label ?? 'shell:nav.home.today'
}
