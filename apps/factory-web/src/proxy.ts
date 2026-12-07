import { NextResponse, type NextRequest } from 'next/server'
import { withReceivedForwardedForAside } from './lib/api/forwarded'
import { REQUEST_PATH_HEADER } from './lib/session/session'

/**
 * B-W2b-F57 (Next.js "proxy", the former middleware): on every request, before any route handler or server component, the
 * X-Forwarded-For this web received is moved aside (lib/api/forwarded.ts), so the `x-forwarded-for` Next.js then writes
 * is this request's TCP peer. Only lib/api/forwarded.ts decides what of the received chain travels on to the API (only
 * from a trusted edge). Every path but Next's own static files: a page's server render calls the API as well.
 *
 * Glitch hunt B25: a page request (not the /api proxy) also carries its own path and query (REQUEST_PATH_HEADER), so an
 * office layout that finds no session can send the person to the sign-in with `next`. A browser's own copy is dropped.
 */
export function proxy(request: NextRequest): NextResponse {
  const headers = withReceivedForwardedForAside(request.headers)
  headers.delete(REQUEST_PATH_HEADER)
  const { pathname, search } = request.nextUrl
  if (!pathname.startsWith('/api/')) headers.set(REQUEST_PATH_HEADER, `${pathname}${search}`)
  return NextResponse.next({ request: { headers } })
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico).*)'],
}
