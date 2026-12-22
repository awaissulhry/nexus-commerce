/**
 * owr-b-45 (GOLIVE found it on the public test tunnel; it must be on before a real person signs in): the web's PAGES carried no
 * Content-Security-Policy, no X-Frame-Options / frame-ancestors and no HSTS — only the API's answers did (factory-api
 * core/security.ts SECURITY_HEADERS). An office page could be framed by another site (clickjacking). ONE place sets them for every
 * answer of this web (next.config.ts `headers()`):
 *
 *   frame-ancestors 'none' + X-Frame-Options DENY   no site may frame a page of ours (the old header for old browsers)
 *   X-Content-Type-Options nosniff                  a file is what its type says
 *   Referrer-Policy strict-origin-when-cross-origin another site learns our origin only, never a page's address
 *   Strict-Transport-Security                       only on an HTTPS request (the edge in front says so: X-Forwarded-Proto https);
 *                                                   never on plain http://localhost
 *   Content-Security-Policy                         what a page may load (below)
 *
 * THE CSP, and what it does NOT do yet (named): Next.js writes its own inline <script> tags into every page (the React Server
 * Components payload), so `script-src` keeps 'unsafe-inline'. A policy without it needs a NONCE per request, and a nonce makes every
 * page render per request — the floor's pages that a tablet keeps for a day (next.config.ts staleTimes, useOffline) would stop working
 * offline. So it blocks every OTHER origin's script, every plugin (object-src 'none'), every <base> and every form sent elsewhere,
 * and framing; the nonce step is left for later.
 *   img-src https:      an e-mail's own pictures (its frame keeps its own stricter CSP: lib/record-thread/popups, mail-to-sort)
 *   *.r2.cloudflarestorage.com   the file store's presigned addresses (factory-api adapters/r2): uploads (connect), pictures, voice
 *   frame-src blob:     the floor's print of a PDF it made, in a hidden frame (the DDT, the carton marks)
 *   'unsafe-eval' + ws:  only under `next dev` (its React refresh and hot reload)
 * Two packages of the build try eval once inside a try/catch (zod 4 `allowsEval`, is-generator-function): the browser reports a
 * blocked eval, the package takes its other path, nothing breaks (measured on the look copy: office, portal, floor pages).
 */

/** The file store's presigned addresses (factory-api adapters/r2/r2.ts: `https://<account>.eu.r2.cloudflarestorage.com`). */
export const FILE_STORE_ORIGINS = ['https://*.r2.cloudflarestorage.com'] as const

export const HSTS_VALUE = 'max-age=63072000; includeSubDomains'

/** The page CSP; `dev` = `next dev` (eval for React refresh, a socket for hot reload). */
export function contentSecurityPolicy(dev: boolean): string {
  const store = FILE_STORE_ORIGINS.join(' ')
  const directives: [string, string][] = [
    ['default-src', "'self'"],
    ['script-src', `'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`],
    ['style-src', "'self' 'unsafe-inline'"],
    ['img-src', "'self' data: blob: https:"],
    ['font-src', "'self' data:"],
    ['connect-src', `'self' ${store}${dev ? ' ws: wss:' : ''}`],
    ['media-src', `'self' data: blob: ${store}`],
    ['worker-src', "'self' blob:"],
    // blob: the floor prints a PDF it made (a DDT, the carton marks) from a hidden frame (floor/tasks/kits/Kits.tsx); lib/print-pdf.ts prints every PDF of the office so
    ['frame-src', "'self' blob:"],
    ['manifest-src', "'self'"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self'"],
    ['frame-ancestors', "'none'"],
  ]
  return directives.map(([name, value]) => `${name} ${value}`).join('; ')
}

/** The headers every answer of this web carries (next.config.ts). */
export function pageSecurityHeaders(dev: boolean): { key: string; value: string }[] {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(dev) },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  ]
}

/** next.config.ts `headers()` rules: the page headers on every path; HSTS only when the edge says the request came over HTTPS. */
export function securityHeaderRules(dev: boolean) {
  return [
    { source: '/:path*', headers: pageSecurityHeaders(dev) },
    { source: '/:path*', has: [{ type: 'header' as const, key: 'x-forwarded-proto', value: 'https' }], headers: [{ key: 'Strict-Transport-Security', value: HSTS_VALUE }] },
  ]
}
