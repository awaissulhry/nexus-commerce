import { NextRequest, NextResponse } from 'next/server'
import { WORKSPACES_ENABLED, isIdentityPath, withoutNextInternals, workspaceFromPath, withoutWorkspace, workspaceHref } from './lib/workspaces/paths'
import { legacyRootRedirect } from './app/fulfillment/outbound/_lib/legacyRootRedirect'
import { FBA_HOME, fbaLegacyRedirect } from './app/fulfillment/outbound/_lib/fbaLegacyRedirect'
import { OUTBOUND_ROOT } from './app/fulfillment/outbound/_lib/outboundRoot'

export function proxy(request: NextRequest) {
  const visibleUrl = new URL(request.url)
  const host = request.headers.get('host') ?? ''
  // Next normalizes loopback aliases to localhost; keep a local rewrite on its original origin.
  if (visibleUrl.hostname === 'localhost' && /^(127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) visibleUrl.host = host
  // A link that a mail program cut in the middle of a letter (`%E0%A4%A`): Next itself answers 500 before any page. With its signs read
  // as they stand it opens a page, or one that says that the link does not work.
  try { decodeURIComponent(request.nextUrl.pathname) } catch {
    const plain = new URL(visibleUrl)
    plain.pathname = request.nextUrl.pathname.replaceAll('%', '%25')
    return NextResponse.redirect(plain, 307)
  }
  const moved = outboundLegacyRedirect(request, visibleUrl)
  if (moved) return moved
  if (!WORKSPACES_ENABLED) return NextResponse.next()
  const path = request.nextUrl.pathname
  const incoming = new Headers(request.headers)
  // These are server routing metadata, never caller-selected authority.
  incoming.delete('x-nexus-page-workspace')
  incoming.set('x-nexus-page-path', withoutWorkspace(path))
  incoming.set('x-nexus-page-method', request.method)
  // What the browser shows, the business and the query with it: the sign-in comes back to exactly this page.
  incoming.set('x-nexus-page-address', withoutNextInternals(path + request.nextUrl.search))
  if (/^\/(?:backend|api)(?:\/|$)/.test(path)) return NextResponse.next({ request: { headers: incoming } })
  const id = workspaceFromPath(path)
  if (id) {
    incoming.set('x-nexus-page-workspace', id)
    const destination = new URL(visibleUrl)
    destination.pathname = withoutWorkspace(path)
    const response = NextResponse.rewrite(destination, { request: { headers: incoming } })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  }
  if (isIdentityPath(path) || path.startsWith('/design')) return NextResponse.next({ request: { headers: incoming } })
  // Same site = the address the browser used. Behind Railway's edge, `next start` builds request.url from its own
  // listening address (https://localhost:3000), so only the Host header names the browser's site (2026-09-29: every
  // link without a profile went to the picker on Railway). Vercel's request.url is already the browser's address.
  const browserHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim() || host
  let referringId: string | null = null
  try {
    const referer = new URL(request.headers.get('referer') ?? '')
    if (referer.origin === visibleUrl.origin || referer.host === browserHost) referringId = workspaceFromPath(referer.pathname)
  } catch { /* A bookmark has no referrer and starts at the profile picker. */ }
  if (referringId && request.method === 'POST' && request.headers.has('next-action')) {
    incoming.set('x-nexus-page-workspace', referringId)
    return NextResponse.next({ request: { headers: incoming } })
  }
  const destination = new URL(visibleUrl)
  if (referringId) destination.pathname = workspaceHref(referringId, path)
  // `next` is the page the person asked for: a client-side navigation's `_rsc` is Next's, not theirs.
  else { destination.pathname = '/profiles'; destination.search = ''; destination.searchParams.set('next', withoutNextInternals(path + request.nextUrl.search)) }
  return NextResponse.redirect(destination, 307)
}

/**
 * Outbound's old root addresses (`?drawer=`, `?tab=shipments`, `?tab=pending`) go to today's address here, before any
 * page renders: a redirect() thrown from the page left a discarded server render whose dev timing React replayed after
 * the redirect ("'OutboundPage' cannot have a negative time stamp"). The business in the path stays; Next's own query
 * parameters (`_rsc`) never ride along.
 */
function outboundLegacyRedirect(request: NextRequest, visibleUrl: URL): NextResponse | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const path = request.nextUrl.pathname
  const bare = withoutWorkspace(path)
  // The old FBA automation pages → the FBA home's views (visual pass P2 §A1; only views already built move).
  const fba = bare.startsWith(`${FBA_HOME}/automation`)
  if (bare !== OUTBOUND_ROOT && !fba) return null
  const query = new URL(withoutNextInternals(bare + request.nextUrl.search), 'http://local').searchParams
  const target = fba ? fbaLegacyRedirect(bare, query) : legacyRootRedirect(query)
  if (!target) return null
  const destination = new URL(visibleUrl)
  const next = new URL(workspaceHref(workspaceFromPath(path), target), 'http://local')
  destination.pathname = next.pathname
  destination.search = next.search
  return NextResponse.redirect(destination, 307)
}

// `backend/` is left out: those API calls are a Vercel external rewrite (next.config.js) and must not start a function
// here first — the paused-site incident of 2026-09-27 (src/lib/workspaces/backendRewrite.cjs). `.well-known/` too: its
// OAuth metadata is a rewrite to the API (src/lib/oauth/oauthRoutes.cjs), never a page that needs a profile.
export const config = { matcher: ['/((?!backend/|\\.well-known/|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|css|js|woff2?)$).*)'] }
