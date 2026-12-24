/** 🔴 The tracking and unsubscribe pages carried one business's fixed name and address for all. (Their language: app/_outside/outside.vitest.test.ts.) */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sellerOf } from './public-seller'

it('names a business only when both its name and its address are known', () => {
  expect(sellerOf({ name: 'Shop One', email: 'help@shop-one.example' })).toEqual({ name: 'Shop One', email: 'help@shop-one.example' })
  for (const unknown of [null, undefined, {}, { name: 'Shop One' }, { name: ' ', email: 'a@b.example' }, { name: 'Shop One', email: 'none' }]) expect(sellerOf(unknown)).toBeNull()
})
it('🔴 no page for a buyer holds an address of its own', () => {
  for (const page of ['app/unsubscribed/page.tsx', 'app/unsubscribed/NoMails.tsx', 'app/track/[trackingNumber]/page.tsx', 'app/track/[trackingNumber]/Parcel.tsx', 'app/r/[token]/positive/Thanks.tsx', 'app/r/[token]/negative/WentWrong.tsx', 'app/_outside/OutsideFrame.tsx', 'app/_outside/buyerWords.ts']) {
    expect(readFileSync(join(__dirname, '..', page), 'utf8'), page).not.toMatch(/mailto:[a-z]|[a-z0-9]+@[a-z0-9]+\.[a-z]{2,}/i)
  }
})
