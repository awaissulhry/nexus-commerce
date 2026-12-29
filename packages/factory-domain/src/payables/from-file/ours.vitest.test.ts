import { describe, expect, it } from 'vitest'
import { mayBeOurs, type Numberless } from './ours'

const one = (id: string, legalName: string, over: Partial<Numberless> = {}): Numberless => ({ id, legalName, tradeName: null, orders: [], ...over })
const OURS = [one('a', 'Demo Fabrics', { orders: ['PO-2026-18010'] }), one('b', 'Demo Zips S.r.l.', { tradeName: 'ZipDemo', orders: ['PO-2026-00002', 'PO-2026-00003'] }), one('c', 'demo fabrics srl')]

describe('is the sender a supplier we have already, without a tax number', () => {
  it('the order that the file names says it, whatever the name', () => {
    expect(mayBeOurs({ name: 'Another Name S.p.A.' }, [null, 'po 2026/00003'], OURS)).toEqual({ id: 'b', by: 'ORDER', order: 'PO-2026-00003' })
  })

  it('else the same name: capitals, accents, dots and the legal form do not count; the first made', () => {
    expect(mayBeOurs({ name: 'DEMO FÀBRICS S.R.L.' }, [], OURS)).toEqual({ id: 'a', by: 'NAME', order: null })
    expect(mayBeOurs({ name: 'Zipdemo' }, ['something'], OURS)).toEqual({ id: 'b', by: 'NAME', order: null })
  })

  it('orders of two of them say nothing, and then the name does', () => {
    expect(mayBeOurs({ name: 'Nobody' }, ['PO-2026-18010', 'PO-2026-00002'], OURS)).toBeNull()
    expect(mayBeOurs({ name: 'Demo Zips' }, ['PO-2026-18010', 'PO-2026-00002'], OURS)?.id).toBe('b')
  })

  it('a name that only looks like it is another one, and no name is nobody', () => {
    for (const name of ['Demo Fabric', 'Demo Fabrics Nord', 'S.r.l.', '', null]) expect(mayBeOurs({ name }, ['', '-'], OURS), String(name)).toBeNull()
  })
})
