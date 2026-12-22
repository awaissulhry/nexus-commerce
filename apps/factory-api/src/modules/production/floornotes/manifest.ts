import { defineManifest } from '../../../core/manifest'

/**
 * A comment or a photo from the floor (B-W2b-47; MES-101, COL-017; design floor.operation "Photo or comment"): the scans'
 * permission at the device's own site (handlers check the work order with can()). The tablet holds no right on threads or
 * files itself: after these checks the note and the files go through as the tenant's system caller, for that work order only.
 */
export const manifest = defineManifest({
  'GET /production/floor-notes/tiles': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/floor-notes/work-orders/:workOrderId': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/floor-notes/work-orders/:workOrderId/files': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/floor-notes/work-orders/:workOrderId/files/:fileId/complete': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  // B-OF-034 (order files tab): the office's open asks for files this tablet answers (its site, its worker's team or floor role, a
  // step of its work); read through the system after these checks, never a worker named.
  'GET /production/floor-notes/asks': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  // ── owb-fl3 (S5 server B; order workflow): Tell the office (with or without the name; ./suggestions.ts) and the Me page's read
  // (./profile.ts; GET /floor/me stays the session's). Every floor role: floor.work at the device's site.
  'POST /floor/suggestions': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/suggestions/files': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/suggestions/files/:fileId/complete': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /floor/me/profile': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  // ── end owb-fl3 ──
  // owb-fl-lm8 (S5 LM round 2): My day's three numbers on Me (./profile.ts myDay) — the signed-in worker's own counts, no money, no PIN.
  'GET /floor/me/day': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  // ── owr-s5-1 (lane owr-, S5): the floor chat, "Floor · everybody" and one chat per basket (platform/threads/floor; its routes are
  // registered here because the route loader does not look under platform/threads, which has a routes file). Every floor role:
  // floor.work at the device's site; every route but the state asks the site's FLOOR_CHAT gate (OFF per site until its notice).
  'GET /floor/chat/state': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /floor/chat': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /floor/chat/:key/messages': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/chat/:key/messages': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/chat/:key/messages/:messageId/ok': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/chat/:key/messages/:messageId/delete': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/chat/:key/files': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/chat/:key/files/:fileId/complete': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  // ── end owr-s5-1 ──
  // owr-s5-7 step 3: search across the floor chats the device may read (the same gate and walls as the list), or in one.
  'GET /floor/chat/search': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
})
