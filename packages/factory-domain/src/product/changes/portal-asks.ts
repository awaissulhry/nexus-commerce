/**
 * owr-s4-34 (full list row 12, design/full-list-2026-12-02/plan.md; the Owner's 3A of 2026-12-02: "a change ask only on the customer's OWN
 * designs"; prototype prod.js:133-138 `prodChanges`, door portal, :181 `prodChange`) — the customer's own change asks of a product, pure.
 *
 * An ask is a product CHANGE REQUEST of source CUSTOMER (changes.prisma: the customer as `partyId`), raised from the portal's product page by
 * the tenant's system after the portal's checks (the partner role reads and writes nothing of change control). The customer reads ONLY the
 * asks its own people made there: its own party, this product, never an office request, a floor request, another customer's, or the design
 * change the office raised from one of the customer's orders (that one is the order's). Each row says only the words, when, and its state in
 * the design's two words (Open / Done) — never a number, a person, the office's decision note or a change order.
 */

/** The design's states of an ask (prod.js:136 `c.state === 'open' ? 'Open' : 'Done'`) + CLOSED: the factory said no (REJECTED). */
export const PORTAL_ASK_STATES = ['OPEN', 'DONE', 'CLOSED'] as const
export type PortalAskState = (typeof PORTAL_ASK_STATES)[number]

/** A change request's status as the customer reads it: still open, done (accepted or done), or closed (the factory said no). */
export function portalAskStateOf(status: string): PortalAskState {
  if (status === 'OPEN' || status === 'IN_REVIEW') return 'OPEN'
  if (status === 'REJECTED') return 'CLOSED'
  return 'DONE'
}

/** Why this person may not ask on this product now: not the customer's own design (3A), no right to ask, an office preview. */
export const PORTAL_ASK_HELD = ['NOT_OWN', 'NO_RIGHT', 'PREVIEW'] as const
export type PortalAskHeld = (typeof PORTAL_ASK_HELD)[number]

export function portalAskHeld(facts: { readonly ownDesign: boolean; readonly mayAsk: boolean; readonly preview: boolean }): PortalAskHeld | null {
  if (!facts.ownDesign) return 'NOT_OWN'
  if (facts.preview) return 'PREVIEW'
  if (!facts.mayAsk) return 'NO_RIGHT'
  return null
}

/** The words of an ask: 1 to 200 characters (the design's field, maxlength 200; the change request's title limit). */
export const PORTAL_ASK_MAX = 200

/** The newest asks the page lists (newest first). */
export const PORTAL_ASKS_SHOWN = 50

/** The refusals in the customer's words ("voi" in Italian, the portal's). */
export const PORTAL_ASK_WORDS = Object.freeze({
  NOT_OWN: { en: 'A change is asked only on your own designs.', it: 'Una modifica si chiede solo sui vostri design.' },
  NO_RIGHT: { en: 'Your access does not ask for changes.', it: 'Il vostro accesso non chiede modifiche.' },
  PREVIEW: { en: 'A preview reads only.', it: 'Un’anteprima legge soltanto.' },
} as const satisfies Record<PortalAskHeld, { en: string; it: string }>)
