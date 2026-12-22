import { describe, expect, it } from 'vitest'
import { claims } from './sources/claims'
import { capacityLoad } from './sources/capacity'
import { demandRows } from './sources/demand'
import { mps } from './sources/mps'
import { mrp } from './sources/mrp'
import { documentsWords, suppliers } from './sources/parties'
import { purchaseOrders } from './sources/purchase-orders'
import { sampleOrders } from './sources/sample-orders'

/** N33 — the files of Purchasing and Planning ask what their screen asks: the filter bar, the saved row and the older words of a link. */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const ask = (source: { query(address: URLSearchParams): unknown }, address: string) => source.query(new URLSearchParams(address))
const WRONG = /one of its filters is not known/

describe('N33: the purchase orders file', () => {
  it('holds the rows of every saved row of the screen, never every order for one of them', () => {
    expect(ask(purchaseOrders, 'view=dueThisWeek')).toEqual({ due: 'THIS_WEEK' })
    expect(ask(purchaseOrders, 'view=deliveryLate')).toEqual({ due: 'LATE' })
    expect(ask(purchaseOrders, 'view=pastConfirmBy')).toEqual({ pastConfirmBy: true })
    expect(ask(purchaseOrders, 'view=supplierReplies')).toEqual({ supplierReplies: true })
    expect(ask(purchaseOrders, 'view=late')).toEqual({ status: 'SENT', waitingOver48h: true })
    expect(ask(purchaseOrders, 'due=LATE')).toEqual({ due: 'LATE' })
    expect(ask(purchaseOrders, 'status=SENT')).toEqual({ status: 'SENT' })
    // Lines, not orders: refused in words.
    expect(() => ask(purchaseOrders, 'view=confirmedLate')).toThrow(/shows lines, not orders/)
  })

  it('reads the bar beside them, and refuses one it does not know', () => {
    expect(ask(purchaseOrders, `view=late&q=PO-1&f=supplier:${ID};expectedOn:late`)).toEqual({ status: 'SENT', waitingOver48h: true, q: 'PO-1', f: `supplier:${ID};expectedOn:late` })
    expect(() => ask(purchaseOrders, 'f=expectedOn:soon')).toThrow(WRONG)
  })
})

describe('N33: the returns and claims file', () => {
  it('holds the rows of the tiles, reads the bar beside the older words, and refuses one it does not know', () => {
    expect(ask(claims, 'view=credit')).toEqual({ status: 'ACCEPTED', creditExpected: true })
    expect(ask(claims, 'view=closedMonth')).toEqual({ status: 'CLOSED', closedThisMonth: true })
    expect(ask(claims, `kind=RETURN&lot=${ID}&f=opened:this-month`)).toEqual({ open: false, kind: 'RETURN', lotId: ID, f: 'opened:this-month' })
    expect(() => ask(claims, 'f=kind:GIFT')).toThrow(WRONG)
  })
})

describe('N33: the sample orders file', () => {
  it('reads the bar beside the older words, and refuses one it does not know', () => {
    expect(ask(sampleOrders, 'rows=all&f=status:CLOSED')).toEqual({ rows: 'ALL', f: 'status:CLOSED' })
    expect(ask(sampleOrders, 'status=SENT')).toEqual({ rows: 'OPEN', status: 'SENT' })
    expect(() => ask(sampleOrders, 'f=status:LOST')).toThrow(WRONG)
  })
})

describe('N33: the suppliers file', () => {
  it('reads its own bar beside the older words, and refuses a customers’ field', () => {
    expect(ask(suppliers, 'view=blocked&kind=ORGANISATION&f=documents:EXPIRING;supplierKind:TANNERY')).toEqual({ role: ['SUPPLIER', 'SUBCONTRACTOR', 'CARRIER'], status: ['BLOCKED'], kind: 'ORGANISATION', f: 'documents:EXPIRING;supplierKind:TANNERY' })
    expect(() => ask(suppliers, 'f=work:NEEDS_US')).toThrow(WRONG)
  })

  it('says the Documents column as the screen does, so a file of "Documents: expiring" keeps its numbers', () => {
    const italian = suppliers.words!.it as Readonly<Record<string, string>>
    const words = (code: string) => italian[code] ?? code
    expect(Object.keys(suppliers.columns)).toContain('documents')
    expect(documentsWords({ valid: 2, expiring: 1, expired: 0, missing: 0 }, words)).toBe('validi: 2 · in scadenza: 1')
    expect(documentsWords({ valid: 0, expiring: 0, expired: 0, missing: 0 }, words)).toBe('Nessuno richiesto')
    expect(documentsWords(null, words)).toBe('Nessuno richiesto')
  })
})

describe('N33: the what to buy and make file', () => {
  it('reads the bar of the list its view draws, and refuses one it does not know', () => {
    expect(ask(mrp, `view=all&f=supplier:${ID};decision:DRAFT&f2=state:DELAYED`)).toEqual({ site: null, view: 'all', q: '', f: `supplier:${ID};decision:DRAFT` })
    expect(ask(mrp, 'view=shortWo&f=action:BUY&f2=state:DELAYED')).toEqual({ site: null, view: 'shortWo', q: '', f: 'state:DELAYED' })
    expect(() => ask(mrp, 'f=decision:LOST')).toThrow(WRONG)
    expect(() => ask(mrp, 'view=shortWo&f2=action:BUY')).toThrow(WRONG)
  })
})

describe('N33: the demand rows file', () => {
  it('reads the page’s bar beside the list’s own words, and refuses one it does not know', () => {
    expect(ask(demandRows, `layer=REMAKES&rq=SO-1&q=jkt&f=customer:${ID};date:late`)).toEqual({ site: null, bucket: 'WEEK', layer: 'REMAKES', q: 'SO-1', f: `customer:${ID};date:late` })
    expect(() => ask(demandRows, 'f=source:FORECAST')).toThrow(WRONG)
  })
})

describe('N33: the production strategy file', () => {
  it('reads the bar beside the older words, several values of one field too, and refuses one it does not know', () => {
    expect(ask(mps, 'q=jkt&strategy=MAKE_TO_STOCK&set=default')).toEqual({ site: null, q: 'jkt', f: 'strategy:MAKE_TO_STOCK;set:default' })
    expect(ask(mps, 'strategy=MAKE_TO_STOCK&kind=LEATHER&f=strategy:MAKE_TO_ORDER,ASSEMBLE_TO_ORDER')).toEqual({ site: null, f: 'strategy:MAKE_TO_ORDER,ASSEMBLE_TO_ORDER' })
    expect(() => ask(mps, 'f=strategy:LATER')).toThrow(WRONG)
  })
})

describe('N33: the capacity file', () => {
  it('reads the bar beside the tile, every tile of the screen, and refuses one it does not know', () => {
    expect(ask(capacityLoad, `tile=subs&f=lane:${ID};overloaded:yes`)).toEqual({ site: null, from: null, to: null, bucket: 'WEEK', tile: 'subs', f: `lane:${ID};overloaded:yes` })
    expect(() => ask(capacityLoad, 'f=overloaded:maybe')).toThrow(WRONG)
  })
})
