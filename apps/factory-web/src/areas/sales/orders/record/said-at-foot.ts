import type { OrderRecordModel } from './record-model'

/**
 * The words that only say "it is done": they are said at the foot of the page and go after some seconds. Every other word stays at the top until it is
 * closed: it asks for something ("waits for production: decide on this page"), or tells what did not happen ("no e-mail address on file"). A new word
 * stays until it is put here.
 */
export const GOES: ReadonlySet<string> = new Set([
  'edit.done.plain',
  'edit.done.plainTold',
  'edit.shipToDone',
  'facts.note.saved',
  'moneyTab.notice.pageStopped',
  'moneyTab.notice.planChanged',
  'moneyTab.notice.priceAccepted',
  'moneyTab.notice.priceUnaccepted',
  'moneyTab.notice.undone',
  'notice.cancelled',
  'notice.closed',
  'notice.healthCleared',
  'notice.promise',
  'notice.ready',
  'notice.reopened',
  'orderFacts.ref.done',
  'priceCheck.card.takenOver',
  'priceCheck.saved',
  'productionTab.floorAsks.answered',
  'productionTab.floorAsks.asked',
  'productionTab.floorAsks.given',
  'productionTab.receipt.done',
  'save.done.plain',
  'wo.changeApplied',
  'wo.changeDeclined',
  'wo.made',
  'wo.taskDone',
])

/** The same of the order's own depth (namespace `sales-orders-depth`): its priority, its season, a yes asked or taken back. */
export const DEPTH_GOES: ReadonlySet<string> = new Set(['notice.asked', 'notice.priority', 'notice.putBack', 'notice.season', 'notice.seasonCleared', 'notice.withdrawn'])

/** A word that is only "done", and has no door, no second line and no link to read. */
export const goes = (notice: OrderRecordModel['notice']): boolean =>
  !!notice && notice.tone === 'success' && notice.words.ns === undefined && GOES.has(notice.words.key) && !notice.door && !notice.told && !notice.linkOnce
