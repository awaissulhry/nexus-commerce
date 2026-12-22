import { floorManifest } from '../../../../floor/install'

/**
 * The floor app's web app manifest (PLT-236: installed like an app): its own scope and start (`/floor`), full screen
 * on a tablet and on a person's own phone. Its one service worker only shows an alarm (src/sw/push.ts); the offline queue is its own.
 */
export function GET() {
  return new Response(JSON.stringify(floorManifest()), { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
}
