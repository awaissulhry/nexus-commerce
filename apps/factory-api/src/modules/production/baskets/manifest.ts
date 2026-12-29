import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * Baskets on the floor (owb- order workflow, S5). Two server builders write this folder: server A (fl1/fl2: the basket read, the
 * home, moves and route edits) and server B (fl3/fl4: the leader's signals, the team home, the board, From the floor). Each keeps
 * its entries in its own marked block; whoever lands second merges by reading and keeps both blocks.
 */
export const manifest = defineManifest({
  // ---- server A (owb-fl1/fl2): the basket read, the home, the department pick, the quality photo, moves, route edits ----
  // One basket: the floor with production.scan at its device's site, the office with production.bundles.view in its grants; the
  // manifest names one permission per route, so the handler asks the right of each door (`SIGNED_IN`, as the departments read).
  'GET /production/baskets/:bundleId': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'GET /production/baskets/home': { audiences: ['floor'], permission: 'production.scan', scope: 'site' },
  // The baskets made from a printed design page (its code is the work order's number): the basket read's own right, at the device's site.
  'GET /production/baskets/of-page': { audiences: ['floor'], permission: 'production.scan', scope: 'site' },
  // The phone's "where am I" (settle 2): the device's own open session, at its own site.
  'POST /floor/session/department': { audiences: ['floor'], permission: 'production.scan', scope: 'site' },
  // The quality step's photo: the scans' right at the device's own site (handlers check the work order with can()).
  'POST /production/baskets/:bundleId/checklist/:stepCode/photo': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/baskets/:bundleId/checklist/:stepCode/photo/:fileId/complete': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  // owb-fl2: a move by hand (FORWARD and Take it here: production.baskets.move; BACK: production.baskets.route) and its undo (own:
  // move; another person's: route) — the kind decides the right, so the handler asks it (`SIGNED_IN`); the work orders with can().
  'POST /production/baskets/move': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'POST /production/baskets/moves/:groupId/undo': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  // owb-fl2: a basket's route changed, and back to normal (the team leader; the office's production manager and floor supervisor).
  'POST /production/baskets/route': { audiences: ['office', 'floor'], permission: 'production.baskets.route', scope: 'record' },
  'POST /production/baskets/route/normal': { audiences: ['office', 'floor'], permission: 'production.baskets.route', scope: 'record' },
  'POST /production/baskets/route/:groupId/undo': { audiences: ['office', 'floor'], permission: 'production.baskets.route', scope: 'record' },
  // ---- end server A ----
  // ---- server B (owb-fl3/fl4): flags, late, team, board, from the floor ----
  // Do this first and Will be late are the team leader's (floor.lead, `_owb-fl-common.md` § 1 D), at the device's own site.
  'POST /production/baskets/flags': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'POST /production/baskets/late': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'POST /production/baskets/late/:id/take-back': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  // owb-fl4: the Baskets board (office workorders.view; floor floor.lead: one route, both rights, the handler asks them), the
  // leader's team home, From the floor (workorders.view) and the office's answer to a late warning (orders.manage).
  'GET /production/baskets/board': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  // owb-fl-lm9: the office menu's number on Baskets board (the board's wall; the handler reads it like the board).
  'GET /production/baskets/board/count': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  'GET /production/baskets/team': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'GET /production/baskets/from-the-floor': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  'POST /production/baskets/late/:id/answer': { audiences: ['office'], permission: 'orders.manage', scope: 'record' },
  // owr-s5-29 step 4: Keep inside of a floor photo — the office only (a floor device, a portal and a link are refused here), the same
  // right as Share with the customer. owr-s5-32 step 1 (the lead d3 "RIGHTS = A"): the route asks the card's read right (workorders.view,
  // which every reader of the card holds); the act's right is the handler's, on THAT order (./from-the-floor.ts mayDecideOnFloorPhoto:
  // files.upload + files.manage, OR orders.manage on the order) — so sales, who holds no files.manage, reaches the handler.
  'POST /production/baskets/from-the-floor/photos/:fileId/keep': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  // owr-s5-32 step 2: Share with the customer — THE NAMED EXCEPTION (./from-the-floor.ts shareFloorPhoto): the office only (a floor device, a
  // portal and a link are refused here), the card's read right here; the act's right on THAT order in the handler (the same as Keep
  // inside). The generic POST /files/:fileId/use-on keeps its own rule (platform/files: files.manage to share outside).
  'POST /production/baskets/from-the-floor/photos/:fileId/share': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  // owb-fl-lm4 (S5 LM round): the team leader's Team card — People missing today and ONE Ask the office for help (floor.lead, the
  // device's own site; the handler checks the worker leads a team there) — and the office's line of the open asks (production.calls
  // .view; Done is today's POST /production/calls/:callId/solve, production.calls.answer).
  'POST /production/baskets/team/missing': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'POST /production/baskets/team/ask': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'GET /production/baskets/team-asks': { audiences: ['office'], permission: 'production.calls.view', scope: 'record' },
  // ---- end server B ----
  // ---- owr-s5-6 (F2, F3): another team's basket — ONE "Help: take it" (floor.work, the device's site; the handler checks the
  // department, the team and the restriction); the handover note's voice (the team leader's: floor.lead, the device's site; the
  // handler checks the note is on the leader's team's line and asks production.dispatch.handover for the writes) ----
  'POST /production/baskets/help-team/stop': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /production/baskets/:bundleId/help-team': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /production/baskets/:bundleId/help-take': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  // Read by the next leader; taken back by its writer (who writes notes: the handler asks that right).
  'POST /production/baskets/team/handover/:noteId/seen': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'POST /production/baskets/team/handover/:noteId/take-back': { audiences: ['floor'], permission: 'production.dispatch.handover', scope: 'site' },
  'POST /production/baskets/team/handover/:noteId/voice': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'POST /production/baskets/team/handover/:noteId/voice/:fileId/complete': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'GET /production/baskets/team/handover/:noteId/voice/:fileId/download': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  // ---- end owr-s5-6 ----
  // ---- owr-s5-20 step 7 (look W-82 (3) c): the design sheet of one basket — the basket read's floor right (production.scan) at the
  // device's site; the handler calls the card (the brand wall) and asks need to know for a restricted order (./design.ts) ----
  'POST /production/baskets/:bundleId/measures': { audiences: ['floor'], permission: 'floor.work', scope: 'record' },
  'GET /production/baskets/:bundleId/design': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  // "All used?" where the basket was cut: asked once, after its Done; who reports the basket says it (./used.ts).
  // Before the first cut: which material, how much, from which lot, where it lies.
  'GET /production/baskets/:bundleId/cut-from': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'GET /production/baskets/:bundleId/used': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/baskets/:bundleId/used': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  // ---- end owr-s5-20 ----
  // ---- owr-s5-c15-fold (BLOCKS.md C12, C13, C19; the Owner's override rule of 12-03): a hold passed for one basket, a first piece's run
  // let go on. The kind of stop decides the right (quality.holds.pass / production.holds.pass / quality.firstpiece.override on the
  // floor; quality.holds.release / workorders.hold / quality.firstpiece.override in the office), so the handler asks it (`SIGNED_IN`:
  // 403 for a reader who may pass nothing that stands); the basket through the basket page's wall (./pass.ts) ----
  'POST /production/baskets/:bundleId/pass': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  // ---- end owr-s5-c15-fold ----
  // ---- the final check of one basket in one press, and its quick undo: who may release garments, over the work order (its customer
  // too: the brand wall); a basket not checked yet also asks the right to record a check (the handler). No right to move baskets: the
  // press is the step's own Done. ./check-once.ts, ./check-undo.ts ----
  'GET /production/baskets/checks': { audiences: ['office'], permission: 'quality.inspections.view', scope: 'company' },
  'POST /production/baskets/pass-and-release': { audiences: ['office'], permission: 'quality.garments.release', scope: 'record' },
  'POST /production/baskets/:bundleId/pass-and-release': { audiences: ['office', 'floor'], permission: 'quality.garments.release', scope: 'record' },
  'POST /production/baskets/:bundleId/release/undo': { audiences: ['office', 'floor'], permission: 'quality.garments.release', scope: 'record' },
  // ---- S5 N25 (owner round 2026-12-17): who has what, for the office's person window (Teams) and basket window: the dispatch board's own
  // right; the handler holds the brand wall and names people only where the site does (./hands.ts) ----
  'GET /production/baskets/hands': { audiences: ['office'], permission: 'production.dispatch.view', scope: 'record' },
  // ---- end S5 N25 ----
})
