/** ISR v2 W0-3 — the shared window address: open, move, tab, close, `with` keys and old keys (rename, lookup). */
import { describe, expect, it } from 'vitest'
import { parseWindowParam, windowHref, withWindow, type WindowSpec } from './windowParam'

// The default shape of an ISR window: `?shipment=…&tab=…`, one old key renamed.
const SHIPMENT: WindowSpec = { key: 'shipment', legacy: [{ key: 'drawer', resolve: 'rename' }] }
// The Outbound shape: a `with` key, the tab under `section`, a renamed key and a looked-up key.
const ORDER: WindowSpec = {
  key: 'order', with: ['parcel'], tabKey: 'section',
  legacy: [{ key: 'drawer', resolve: 'rename' }, { key: 'id', resolve: 'lookup' }],
}

describe('parseWindowParam', () => {
  it('reads the row, its tab and its with keys; nothing of them while closed', () => {
    expect(parseWindowParam(SHIPMENT, '?shipment=s1&tab=lines&view=open')).toEqual({ id: 's1', extras: {}, tab: 'lines', legacy: null })
    expect(parseWindowParam(SHIPMENT, 'tab=lines')).toEqual({ id: null, extras: {}, tab: null, legacy: null })
    expect(parseWindowParam(ORDER, 'order=o1&parcel=p1&section=customs&tab=held')).toEqual({ id: 'o1', extras: { parcel: 'p1' }, tab: 'customs', legacy: null })
    expect(parseWindowParam(ORDER, 'parcel=p1')).toEqual({ id: null, extras: { parcel: null }, tab: null, legacy: null })
  })

  it('blank values are none; the first array value counts', () => {
    expect(parseWindowParam(SHIPMENT, 'shipment=%20').id).toBeNull()
    expect(parseWindowParam(SHIPMENT, { shipment: ['s1', 's2'] }).id).toBe('s1')
    expect(parseWindowParam(SHIPMENT, new URLSearchParams('shipment=s3')).id).toBe('s3')
  })

  it('names the first old key while closed; an open window wins over old keys', () => {
    expect(parseWindowParam(SHIPMENT, 'drawer=s9').legacy).toEqual({ key: 'drawer', value: 's9', resolve: 'rename' })
    expect(parseWindowParam(ORDER, 'id=p9').legacy).toEqual({ key: 'id', value: 'p9', resolve: 'lookup' })
    expect(parseWindowParam(ORDER, 'drawer=o9&id=p9').legacy?.key).toBe('drawer')
    expect(parseWindowParam(ORDER, 'order=o1&drawer=o9&id=p9').legacy).toBeNull()
  })
})

describe('withWindow and windowHref', () => {
  it('opens, moves and closes, keeping every other key in place', () => {
    expect(withWindow(SHIPMENT, 'view=open', 's1')).toBe('view=open&shipment=s1')
    expect(withWindow(SHIPMENT, 'view=open&shipment=s1&tab=lines', 's2', undefined, 'lines')).toBe('view=open&shipment=s2&tab=lines')
    expect(withWindow(SHIPMENT, '?view=open&shipment=s1&tab=lines', null)).toBe('view=open')
    expect(withWindow(SHIPMENT, 'shipment=s1', null)).toBe('')
  })

  it('a with key is written only with the window; the tab key may be another name than the page tabs', () => {
    expect(withWindow(ORDER, 'tab=held', 'o1', { parcel: 'p1' }, 'customs')).toBe('tab=held&order=o1&parcel=p1&section=customs')
    expect(withWindow(ORDER, 'tab=held&order=o1&parcel=p1&section=customs', 'o2')).toBe('tab=held&order=o2')
    expect(withWindow(ORDER, 'tab=held&order=o1&parcel=p1&section=customs', null)).toBe('tab=held')
  })

  it('always drops the old keys when it writes', () => {
    expect(withWindow(SHIPMENT, 'drawer=s9&view=open', 's9')).toBe('view=open&shipment=s9')
    expect(withWindow(ORDER, 'id=p9', 'o9', { parcel: 'p9' })).toBe('order=o9&parcel=p9')
  })

  it('builds a link to a page with the window open', () => {
    expect(windowHref(SHIPMENT, '/fulfillment/inbound', 's1')).toBe('/fulfillment/inbound?shipment=s1')
    expect(windowHref(SHIPMENT, '/fulfillment/inbound?view=late', 's1', undefined, 'qc')).toBe('/fulfillment/inbound?view=late&shipment=s1&tab=qc')
  })
})
