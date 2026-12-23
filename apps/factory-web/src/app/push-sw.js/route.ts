import { floorKeepsPage } from '../../floor/install'
import { KEEPING_WORKER_SOURCE, PUSH_WORKER_SOURCE } from '../../sw/push'

/**
 * The web's one service worker (B-W2b-388, src/sw/push.ts), at the web's root so its scope may be the whole web. Sent fresh every time (a new
 * worker replaces the old one at once), as the server says it now: with the floor's page for a load without a network, or without it.
 */
export const dynamic = 'force-dynamic'

export function GET() {
  return new Response(floorKeepsPage() ? KEEPING_WORKER_SOURCE : PUSH_WORKER_SOURCE, {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache, no-store', 'service-worker-allowed': '/' },
  })
}
