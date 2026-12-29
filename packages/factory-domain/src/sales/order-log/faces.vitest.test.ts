import { describe, expect, it } from 'vitest'
import { ACTION_FACES, ACTION_ICONS, actionFaceOf, CUSTOMER_ALLOWED_ACTIONS, CUSTOMER_OWN_ROWS_ONLY, customerMayRead, DESIGNERS_SHARE_ACTION, DESIGNERS_STOP_ACTION, floorFaceOf, ORDER_LOG_ACTIONS, PICTURE_SET_ACTION, SENT_HEADER_CHANGED_ACTION, SILENT_ACTIONS, SENT_LINE_ADDED_ACTION, SENT_LINE_CHANGED_ACTION, SENT_LINE_PUT_BACK_ACTION, SENT_LINE_REMOVED_ACTION, SENT_PEOPLE_CHANGED_ACTION, whoFaceOf, type LogActorRow } from './faces'

/** owb- (order workflow, b2.4): who each door sees on a log row, and the customer's ALLOW-list. Made-up names only. */
const ALPHA = 'party-brand-alpha'
const BETA = 'party-brand-beta'
const office: LogActorRow = { audience: 'OFFICE', actorId: 'user-sam', actorName: 'Sam Sales' }
const worker: LogActorRow = { audience: 'FLOOR', actorId: 'worker-pia', actorName: 'Pia Stitcher', departmentNo: 4 }
const buyer: LogActorRow = { audience: 'PARTNER', actorId: 'user-bianca', actorName: 'Bianca Buyer', actorPartyId: ALPHA }
const system: LogActorRow = { audience: 'SYSTEM', actorId: 'system', actorName: null }

describe('whoFaceOf: one log, three faces', () => {
  it('office: names (office user, customer person); a worker by name only behind an open gate, else the department', () => {
    expect(whoFaceOf(office, 'office', { workerNamesOpen: false })).toEqual({ face: 'PERSON', name: 'Sam Sales', departmentNo: null })
    expect(whoFaceOf(buyer, 'office', { workerNamesOpen: false })).toEqual({ face: 'PERSON', name: 'Bianca Buyer', departmentNo: null })
    expect(whoFaceOf(worker, 'office', { workerNamesOpen: true })).toEqual({ face: 'PERSON', name: 'Pia Stitcher', departmentNo: null })
    expect(whoFaceOf(worker, 'office', { workerNamesOpen: false })).toEqual({ face: 'DEPARTMENT', name: null, departmentNo: 4 })
    expect(whoFaceOf(system, 'office', { workerNamesOpen: true })).toEqual({ face: 'SYSTEM', name: null, departmentNo: null })
  })

  it('portal: a worker\'s name never reaches the customer, nor an office person\'s — "The factory"; its own colleague by name', () => {
    for (const row of [office, worker, { ...worker, departmentNo: null }]) {
      const who = whoFaceOf(row, 'portal', { workerNamesOpen: true, viewerPartyId: ALPHA })
      expect(who).toEqual({ face: 'THE_FACTORY', name: null, departmentNo: null })
      expect(JSON.stringify(who)).not.toContain('Pia')
      expect(JSON.stringify(who)).not.toContain('Sam')
    }
    expect(whoFaceOf(buyer, 'portal', { workerNamesOpen: false, viewerPartyId: ALPHA })).toEqual({ face: 'PERSON', name: 'Bianca Buyer', departmentNo: null })
    // Brand wall: another customer's person is never named to this one.
    expect(whoFaceOf(buyer, 'portal', { workerNamesOpen: false, viewerPartyId: BETA })).toEqual({ face: 'THE_FACTORY', name: null, departmentNo: null })
    expect(whoFaceOf(buyer, 'portal', { workerNamesOpen: false, viewerPartyId: null })).toMatchObject({ face: 'THE_FACTORY' })
  })

  it('floor: "You" for the device\'s worker, "Office" for the office and the customer, the department for a colleague — never a name, gate or not', () => {
    expect(whoFaceOf(worker, 'floor', { workerNamesOpen: true, viewerWorkerId: 'worker-pia' })).toEqual({ face: 'YOU', name: null, departmentNo: null })
    expect(whoFaceOf(worker, 'floor', { workerNamesOpen: true, viewerWorkerId: 'worker-ola' })).toEqual({ face: 'DEPARTMENT', name: null, departmentNo: 4 })
    expect(whoFaceOf(office, 'floor', { workerNamesOpen: true, viewerWorkerId: 'worker-pia' })).toEqual({ face: 'OFFICE', name: null, departmentNo: null })
    expect(whoFaceOf(buyer, 'floor', { workerNamesOpen: true, viewerWorkerId: 'worker-pia' })).toEqual({ face: 'OFFICE', name: null, departmentNo: null })
    const faces = floorFaceOf([worker, office, buyer, system, { ...worker, actorId: 'worker-ola', actorName: 'Ola Cutter', departmentNo: 2 }], { viewerWorkerId: 'worker-pia' })
    expect(faces.map((who) => who.face)).toEqual(['YOU', 'OFFICE', 'OFFICE', 'SYSTEM', 'DEPARTMENT'])
    expect(faces.every((who) => who.name === null)).toBe(true)
    // A hidden-name floor: no viewer worker known, still no name anywhere.
    expect(floorFaceOf([worker], {}).map((who) => who.name)).toEqual([null])
  })
})

describe('the actions: one word and one icon each', () => {
  it('an end that was taken back says so: our no, a cancel, a close; a step of the machine has no word and is not asked for', () => {
    expect(['portalOrdering.refuseBack', 'orders.cancelBack', 'orders.closeBack'].map((action) => actionFaceOf(action).key)).toEqual(['NO_TAKEN_BACK', 'CANCEL_TAKEN_BACK', 'CLOSE_TAKEN_BACK'])
    for (const action of SILENT_ACTIONS) expect(actionFaceOf(action).key, action).toBe('OTHER')
  })

  it('every word key has one icon; every mapped action names a known key; an unknown action is OTHER', () => {
    expect(Object.keys(ACTION_ICONS).sort()).toEqual([...ORDER_LOG_ACTIONS].sort())
    for (const [action, faceOf] of Object.entries(ACTION_FACES)) {
      expect(ORDER_LOG_ACTIONS, action).toContain(faceOf.key)
      expect(faceOf.icon, action).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
    expect(actionFaceOf(PICTURE_SET_ACTION)).toEqual({ key: 'PICTURE_SET', icon: 'image' })
    expect(actionFaceOf('orders.changePromise')).toEqual({ key: 'PROMISE_MOVED', icon: 'calendar-clock' })
    expect(actionFaceOf('production.holds.place')).toEqual({ key: 'OTHER', icon: 'history' })
  })

  it('owb-b7: the four office acts of an order and the floor\'s basket moves have office words — never on the customer\'s ALLOW-list', () => {
    const office = {
      'orders.restrict': { key: 'RESTRICTION_CHANGED', icon: 'lock' },
      'orders.paymentNotice.answer': { key: 'NOTICE_ANSWERED', icon: 'hand-coins' },
      'orders.files.zip': { key: 'FILES_DOWNLOADED', icon: 'download' },
      'orders.designer.give': { key: 'DESIGNER_GIVEN', icon: 'user-plus' },
      // S5 (ask 09:28): ONE word for a move, its undo, a route change and the route set back to normal.
      'production.baskets.move': { key: 'CHANGED_ON_FLOOR', icon: 'factory' },
      'production.baskets.moveUndo': { key: 'CHANGED_ON_FLOOR', icon: 'factory' },
      'production.baskets.route': { key: 'CHANGED_ON_FLOOR', icon: 'factory' },
      'production.baskets.routeNormal': { key: 'CHANGED_ON_FLOOR', icon: 'factory' },
      'production.newDesignOnFloor': { key: 'DESIGN_ON_FLOOR', icon: 'image' },
      'files.setVisibility': { key: 'FILE_READERS_CHANGED', icon: 'lock' },
      // owr-s5-30 (S2's yes 2026-12-02): the office kept a floor photo inside — office words, a lock.
      'production.keepFloorPhoto': { key: 'FLOOR_PHOTO_KEPT', icon: 'lock' },
      // owr-s2-bgf3: the stage set by hand and its clear — office words, the production mark.
      'production.setBrandStage': { key: 'STAGE_BY_HAND', icon: 'factory' },
      'production.clearBrandStage': { key: 'STAGE_BY_HAND_CLEARED', icon: 'factory' },
    } as const
    for (const [action, faceOf] of Object.entries(office)) {
      expect(actionFaceOf(action), action).toEqual(faceOf)
      expect(ACTION_FACES[action], action).toEqual(faceOf)
      expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(false)
      expect(CUSTOMER_OWN_ROWS_ONLY.has(action), action).toBe(false)
      // Not even a customer's own person's row of it reaches the customer.
      expect(customerMayRead({ action, audience: 'PARTNER', actorPartyId: ALPHA }, ALPHA), action).toBe(false)
    }
    expect(ORDER_LOG_ACTIONS).toEqual(expect.arrayContaining(['RESTRICTION_CHANGED', 'NOTICE_ANSWERED', 'FILES_DOWNLOADED', 'DESIGNER_GIVEN', 'CHANGED_ON_FLOOR']))
    // No allowed action reads as one of these office words.
    for (const action of CUSTOMER_ALLOWED_ACTIONS) expect(['RESTRICTION_CHANGED', 'NOTICE_ANSWERED', 'FILES_DOWNLOADED', 'DESIGNER_GIVEN', 'CHANGED_ON_FLOOR'], action).not.toContain(actionFaceOf(action).key)
  })
})

describe('the customer\'s ALLOW-list (never a hide-list)', () => {
  it('holds the life, the promise, the picture, the shipments; never a hold, Rush, a note, a cost, a price, a team, a basket move', () => {
    for (const action of ['portalOrdering.send', 'portalOrdering.withdraw', 'orders.changePromise', PICTURE_SET_ACTION, 'orders.markReady', 'orders.cancel', 'shipping.ship', 'shipping.recordPod']) expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(true)
    for (const action of ['orders.priority', 'shipping.holdPlaced', 'shipping.placeHold', 'quality.holds.place', 'orders.close', 'orders.moneyPlan', 'orders.waiveDeposit', 'brandPrices.fromRequest', 'portalOrdering.takePrices', 'credit.orderGoesOn', 'orders.askApproval', 'tasks.create', 'production.baskets.move', 'production.teams.assign', 'orders.restrict', 'sales.orderChangeNotes', 'threads.post', 'notes.add']) expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(false)
    // An office note action is not on the list — whatever its name.
    expect([...CUSTOMER_ALLOWED_ACTIONS].filter((action) => /note|hold|cost|price|rush|priority|team|basket|worker/i.test(action))).toEqual([])
    // Every allowed action has a word of its own (never OTHER to a customer).
    for (const action of CUSTOMER_ALLOWED_ACTIONS) expect(actionFaceOf(action).key, action).not.toBe('OTHER')
    for (const action of CUSTOMER_OWN_ROWS_ONLY) expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(true)
  })

  it('lines added or taken out: the customer reads its OWN people\'s rows only; a row of another party never', () => {
    expect(customerMayRead({ action: 'portalOrdering.addLines', audience: 'PARTNER', actorPartyId: ALPHA }, ALPHA)).toBe(true)
    expect(customerMayRead({ action: 'portalOrdering.addLines', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
    expect(customerMayRead({ action: 'portalOrdering.removeLine', audience: 'PARTNER', actorPartyId: BETA }, ALPHA)).toBe(false)
    expect(customerMayRead({ action: 'orders.changePromise', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(true)
    expect(customerMayRead({ action: 'orders.priority', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
    // owr-s5-30: the office's Keep inside of a floor photo never reaches the customer (P fplus.js:215 internal).
    expect(customerMayRead({ action: 'production.keepFloorPhoto', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
    // owr-s2-bgf3: a stage set by hand (and its clear) never reaches the customer — who, why and "by hand" stay inside.
    for (const action of ['production.setBrandStage', 'production.clearBrandStage']) expect(customerMayRead({ action, audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
  })

  // owr-s5-33 (S2's yes 2026-12-02; P fplus.js:213 fphShare): the factory shared a floor photo with the customer — its face (send).
  // owr-s5-35 (S2's yes; look11): an OFFICE row only, as P's customer log (no 'Photo' in P_WHAT).
  it('a floor photo shared with the customer: FLOOR_PHOTO_SHARED (send), an office row — the customer never reads it', () => {
    expect(actionFaceOf('production.shareFloorPhoto')).toEqual({ key: 'FLOOR_PHOTO_SHARED', icon: 'send' })
    expect(ACTION_FACES['production.shareFloorPhoto']).toEqual({ key: 'FLOOR_PHOTO_SHARED', icon: 'send' })
    // owr-s5-35 (pin moved to the design; look11): OFFICE only — P's customer log shows no 'Photo' row (core.js:458 P_WHAT).
    expect(CUSTOMER_ALLOWED_ACTIONS.has('production.shareFloorPhoto')).toBe(false)
    expect(CUSTOMER_OWN_ROWS_ONLY.has('production.shareFloorPhoto')).toBe(false)
    expect(customerMayRead({ action: 'production.shareFloorPhoto', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
  })

  // owb-of-wf3 (the Owner 2026-11-30 "Follow the design": the office adds a piece to a SENT order; prototype P_WHAT "Line added").
  it('a line the office added to a SENT order is the customer\'s news: "Lines added", "The factory", never a name; the draft rows stay own-only', () => {
    expect(SENT_LINE_ADDED_ACTION).toBe('portalOrdering.addSentLine')
    expect(actionFaceOf(SENT_LINE_ADDED_ACTION)).toEqual({ key: 'LINES_ADDED', icon: 'list-plus' })
    expect(CUSTOMER_ALLOWED_ACTIONS.has(SENT_LINE_ADDED_ACTION)).toBe(true)
    expect(CUSTOMER_OWN_ROWS_ONLY.has(SENT_LINE_ADDED_ACTION)).toBe(false)
    expect(customerMayRead({ action: SENT_LINE_ADDED_ACTION, audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(true)
    expect(whoFaceOf({ audience: 'OFFICE', actorId: 'sam', actorName: 'Sam Sales' }, 'portal', { workerNamesOpen: false, viewerPartyId: ALPHA })).toEqual({ face: 'THE_FACTORY', name: null, departmentNo: null })
    // the factory's own lines on a DRAFT stay inside (unchanged)
    expect(customerMayRead({ action: 'portalOrdering.addCustomLine', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
  })

  // owb-of-wf5 (the Owner 2026-11-30 "Follow the design": the office edits a SENT order's cells and takes a line out; prototype P_WHAT
  // "Sizes · piece n" … and "Line taken out" — but never "Subject" or "Wanted date").
  it('a line the office changed or took out of a SENT order is the customer\'s news, by "The factory"; its subject or wanted day stays inside', () => {
    expect(SENT_LINE_CHANGED_ACTION).toBe('portalOrdering.changeSentLine')
    expect(SENT_LINE_REMOVED_ACTION).toBe('portalOrdering.removeSentLine')
    expect(actionFaceOf(SENT_LINE_CHANGED_ACTION)).toEqual({ key: 'LINE_CHANGED', icon: 'pencil-line' })
    expect(actionFaceOf(SENT_LINE_REMOVED_ACTION)).toEqual({ key: 'LINE_TAKEN_OUT', icon: 'list-minus' })
    for (const action of [SENT_LINE_CHANGED_ACTION, SENT_LINE_REMOVED_ACTION]) {
      expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(true)
      expect(CUSTOMER_OWN_ROWS_ONLY.has(action), action).toBe(false)
      expect(customerMayRead({ action, audience: 'OFFICE', actorPartyId: null }, ALPHA), action).toBe(true)
    }
    // the header of a sent order: office only ("A change"), on no customer list
    expect(SENT_HEADER_CHANGED_ACTION).toBe('portalOrdering.changeSentHeader')
    expect(actionFaceOf(SENT_HEADER_CHANGED_ACTION)).toEqual({ key: 'OTHER', icon: 'history' })
    expect(CUSTOMER_ALLOWED_ACTIONS.has(SENT_HEADER_CHANGED_ACTION)).toBe(false)
    expect(customerMayRead({ action: SENT_HEADER_CHANGED_ACTION, audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
    // the factory's changes on a DRAFT stay inside (unchanged)
    expect(customerMayRead({ action: 'portalOrdering.changeLine', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
    expect(customerMayRead({ action: 'portalOrdering.removeLine', audience: 'OFFICE', actorPartyId: null }, ALPHA)).toBe(false)
  })

  it('s2-sent-lines: a line the office put back on a SENT order, and a new number of people on a row of it, are the customer\'s news too; on a draft they stay inside', () => {
    expect(actionFaceOf(SENT_LINE_PUT_BACK_ACTION)).toEqual({ key: 'LINE_PUT_BACK', icon: 'undo-2' })
    expect(actionFaceOf('portalOrdering.putBackLine')).toEqual({ key: 'LINE_PUT_BACK', icon: 'undo-2' })
    expect(actionFaceOf(SENT_PEOPLE_CHANGED_ACTION)).toEqual({ key: 'PEOPLE_CHANGED', icon: 'users' })
    for (const action of [SENT_LINE_PUT_BACK_ACTION, SENT_PEOPLE_CHANGED_ACTION]) {
      expect(CUSTOMER_OWN_ROWS_ONLY.has(action), action).toBe(false)
      expect(customerMayRead({ action, audience: 'OFFICE', actorPartyId: null }, ALPHA), action).toBe(true)
    }
    for (const action of ['portalOrdering.putBackLine', 'portalOrdering.addPeople', 'portalOrdering.changePerson', 'portalOrdering.removePerson']) expect(customerMayRead({ action, audience: 'OFFICE', actorPartyId: null }, ALPHA), action).toBe(false)
  })
})

// N22 (owner round 2026-12-17, session 6): what the customer's Admin lets the designers see of an order.
it('shared with the designers, and stopped: both doors read it, each with its own word and a drawn icon', () => {
  expect(actionFaceOf(DESIGNERS_SHARE_ACTION)).toEqual({ key: 'DESIGNERS_SHARED', icon: 'users' })
  expect(actionFaceOf(DESIGNERS_STOP_ACTION)).toEqual({ key: 'DESIGNERS_STOPPED', icon: 'lock' })
  for (const action of [DESIGNERS_SHARE_ACTION, DESIGNERS_STOP_ACTION]) {
    expect(customerMayRead({ action, audience: 'PARTNER', actorPartyId: ALPHA }, ALPHA), action).toBe(true)
    expect(CUSTOMER_OWN_ROWS_ONLY.has(action), action).toBe(false)
  }
})
