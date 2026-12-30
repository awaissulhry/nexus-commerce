import { describe, expect, it } from 'vitest'
import { mayBeOurs, type Numberless } from './ours'

const one = (id: string, legalName: string, over: Partial<Numberless> = {}): Numberless => ({ id, legalName, tradeName: null, orders: [], ...over })
const OURS = [one('a', 'Demo Fabrics', { orders: ['PO-2026-18010'] }), one('b', 'Demo Zips S.r.l.', { tradeName: 'ZipDemo', orders: ['PO-2026-00002', 'PO-2026-00003'] }), one('c', 'demo fabrics srl')]

describe('is the sender a supplier we have already, without a tax number', () => {
  it('the order that the file names, and the name with it: yes stands there already', () => {
    for (const name of ['Demo Zips', 'ZIPDEMO', 'Demo Zip', 'Demo Zips di Demo Mario & C.']) expect(mayBeOurs({ name }, [null, 'po 2026/00003'], OURS), name).toEqual({ id: 'b', by: 'ORDER', order: 'PO-2026-00003', sure: true })
  })

  it('the order alone is no sign to go by: a carrier names it too, on its own bill', () => {
    expect(mayBeOurs({ name: 'FAST CARRIERS S.R.L.' }, ['PO-2026-00003'], OURS)).toEqual({ id: 'b', by: 'ORDER', order: 'PO-2026-00003', sure: false })
    // One of ours has the carrier's name: that one is asked for, not whom the order was sent to.
    const carrier = one('g', 'Fast Carriers')
    expect(mayBeOurs({ name: 'FAST CARRIERS S.R.L.' }, ['PO-2026-00003'], [...OURS, carrier])).toEqual({ id: 'g', by: 'NAME', order: null, sure: false })
    expect(mayBeOurs({ name: 'Fast Carriers of the North S.r.l.' }, ['PO-2026-00003'], [...OURS, carrier])).toEqual({ id: 'g', by: 'LIKE', order: null, sure: false })
  })

  it('else the same name: capitals, accents, dots and the legal form do not count; the first made', () => {
    expect(mayBeOurs({ name: 'DEMO FÀBRICS S.R.L.' }, [], OURS)).toEqual({ id: 'a', by: 'NAME', order: null, sure: false })
    expect(mayBeOurs({ name: 'Zipdemo' }, ['something'], OURS)).toEqual({ id: 'b', by: 'NAME', order: null, sure: false })
  })

  it('orders of two of them say nothing, and then the name does', () => {
    expect(mayBeOurs({ name: 'Nobody' }, ['PO-2026-18010', 'PO-2026-00002'], OURS)).toBeNull()
    expect(mayBeOurs({ name: 'Demo Zips' }, ['PO-2026-18010', 'PO-2026-00002'], OURS)?.id).toBe('b')
  })

  it('a name that is nearly the same is asked for too, the nearest one; it says that it is only nearly', () => {
    expect(mayBeOurs({ name: 'Demo Fabrcs' }, [], OURS)).toEqual({ id: 'a', by: 'LIKE', order: null, sure: false })
    expect(mayBeOurs({ name: 'Demo Zip' }, [], OURS)).toEqual({ id: 'b', by: 'LIKE', order: null, sure: false })
  })

  it('we wrote it short: every word of our name stands in theirs; not the other way round; of two, the one that says more', () => {
    const short = [one('d', 'Rossi'), one('e', 'Conceria Rossi'), one('f', 'KKZ')]
    expect(mayBeOurs({ name: 'CONCERIA ROSSI DI ROSSI MARIO & C. S.N.C.' }, [], short)).toEqual({ id: 'e', by: 'LIKE', order: null, sure: false })
    expect(mayBeOurs({ name: 'KKZ ITALIA S.P.A.' }, [], short)?.id).toBe('f')
    expect(mayBeOurs({ name: 'Conceria' }, [], short)).toBeNull()
    expect(mayBeOurs({ name: 'Rossini Tessuti S.r.l.' }, [], short)).toBeNull()
  })

  it('one word of ours in their name, and our order: asked, and no answer stands there', () => {
    expect(mayBeOurs({ name: 'CARRIERS OF THE NORTH S.R.L.' }, ['PO-2026-00011'], [one('k', 'Carriers', { orders: ['PO-2026-00011'] })])).toEqual({ id: 'k', by: 'ORDER', order: 'PO-2026-00011', sure: false })
    expect(mayBeOurs({ name: 'CARRIERS S.R.L.' }, ['PO-2026-00011'], [one('k', 'Carriers', { orders: ['PO-2026-00011'] })])?.sure).toBe(true)
  })

  it('the order goes to one whose name is near, and another of ours has the very name: a person says who', () => {
    const two = [one('h', 'Demo Yarns', { orders: ['PO-2026-00009'] }), one('i', 'Demo Yarn')]
    expect(mayBeOurs({ name: 'Demo Yarn' }, ['PO-2026-00009'], two)).toEqual({ id: 'i', by: 'NAME', order: null, sure: false })
    // Two of the same name: the order says which.
    expect(mayBeOurs({ name: 'Demo Fabrics' }, ['PO-2026-00010'], [...OURS, one('j', 'Demo Fabrics', { orders: ['PO-2026-00010'] })])).toEqual({ id: 'j', by: 'ORDER', order: 'PO-2026-00010', sure: true })
  })

  it('another name is somebody else, and no name is nobody', () => {
    for (const name of ['Demo', 'Yarns of the North', 'S.r.l.', '', null]) expect(mayBeOurs({ name }, ['', '-'], OURS), String(name)).toBeNull()
  })
})
