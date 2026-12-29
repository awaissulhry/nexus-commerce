import { defineManifest, SIGNED_IN } from '../../core/manifest'

/**
 * The office shell's notices (B-W2b-F49; Owner rule W2b-6 "a test mode shows a banner on every page while it is on", for
 * everyone): any signed-in office person, no permission, tenant-wide; the handler names only the companies and sites the
 * person's own grants reach (reachWhere). Floor, partner and link sessions are refused (403) as on every office route.
 */
export const manifest = defineManifest({
  'GET /shell/notices': { audiences: ['office'], permission: SIGNED_IN, scope: 'tenant' },
  // "a person is at the message with Undo" (./undo-keep.ts): any signed-in person of the office or the portal, about requests of their own page.
  'POST /shell/undo-keep': { audiences: ['office', 'partner'], permission: SIGNED_IN, scope: 'tenant' },
  // owr-b-4: the office menu's numbers (./nav-counts.ts) — any signed-in office person; each key only with that page's own right,
  // counted under the page's own walls (each record checked with can() / scopeWhere, `record`). Floor, partner, link: 403.
  'GET /shell/nav-counts': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
})
