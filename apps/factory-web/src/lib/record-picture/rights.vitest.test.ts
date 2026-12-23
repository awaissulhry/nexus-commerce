import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { OfficeSessionProvider } from '../session/context'
import type { OfficeSession } from '../session/session'
import { render } from '../record-thread/parts/testing'
import type { PictureSource } from './model'
import { mayAskPictures } from './rights'
import { RecordPicture } from './view/RecordPicture'

/** Pictures are asked for by people who may see the records; anybody else gets the plain sign at once, and no question goes out. */
const permissionsOf = (role: string): readonly string[] => templateOf(role)!.permissions
const draw = (source: PictureSource, permissions: readonly string[] | null) => {
  const picture = createElement(RecordPicture, { source, recordId: 'made-up-1', number: 'SEED-SO-1', size: 'cell', read: vi.fn(async () => []) })
  return render(permissions === null ? picture : createElement(OfficeSessionProvider, { session: { permissions, company: null } as unknown as OfficeSession, children: picture }))
}

describe('who may ask for a record\'s picture', () => {
  it('orders: who sees orders, or the orders they are on; each other record its own right', () => {
    expect(mayAskPictures('order', ['orders.view'])).toBe(true)
    expect(mayAskPictures('portalOrder', ['orders.view.own'])).toBe(true)
    expect(mayAskPictures('order', ['production.view'])).toBe(false)
    expect(mayAskPictures('quote', ['orders.view'])).toBe(false)
    expect(mayAskPictures('request', ['sales.inquiries.view'])).toBe(true)
    expect(mayAskPictures('workorder', ['workorders.view'])).toBe(true)
  })

  it('the portal and the floor keep their own walls: nothing is held back there', () => {
    for (const source of ['order', 'customerOrder', 'customerRequest', 'basket'] as const) expect(mayAskPictures(source, null)).toBe(true)
    expect(mayAskPictures('customerOrder', [])).toBe(true)
  })

  it('an inspector sees the plain sign at once, a salesperson the place that waits for the picture', () => {
    const waits = draw('order', null)
    expect(draw('order', permissionsOf('sales'))).toBe(waits)
    expect(draw('order', permissionsOf('quality_inspector'))).not.toBe(waits)
    expect(draw('order', permissionsOf('quality_inspector'))).toBe(draw('order', []))
  })
})
