import { defineManifest, PUBLIC, SIGNED_IN } from '../../../core/manifest'

/**
 * Portal sign-in (B-W2b-159; A1 §3.10). Signing in and out are public (they check their own code, link or cookie, the
 * CSRF double submit and the abuse guard); the person's own routes need a portal session of their party (no permission:
 * they work before the first visit, when the session holds none).
 */
export const manifest = defineManifest({
  'POST /portal/signin/start': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/signin/code': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/signin/link/preview': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/signin/link': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  // The first visit by the invitation's own link: the token proves itself (welcome.ts).
  'POST /portal/invitation/preview': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/invitation/accept': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  // A customer's people: their own password, a new one by a link the office gave, and "ask for a new link" (password.ts, password-link.ts, ask.ts).
  'POST /portal/signin/password': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/signin/ask': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/password/preview': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/password/set': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  'POST /portal/sign-out': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  'GET /portal/me': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'POST /portal/sessions/refresh': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  // B-W2b-173: the person's own language (the person menu); works before the first visit, like the session's own routes.
  'POST /portal/me/locale': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'GET /portal/terms': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'POST /portal/first-visit': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'POST /portal/step-up/start': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'POST /portal/step-up': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'POST /portal/step-up/password': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'POST /portal/me/password': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  // B-W2b-196: the Account page — the person's own name and language, their sessions (work before the first visit, like the
  // session's own routes), and what the factory holds for invoicing the organisation (the Account page's permission).
  'POST /portal/me/profile': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'GET /portal/sessions': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'POST /portal/sessions/end-others': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'GET /portal/company': { audiences: ['partner'], permission: 'portal.colleagues.view', scope: 'party' },
})
