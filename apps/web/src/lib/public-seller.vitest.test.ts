/** 🔴 The tracking and unsubscribe pages carried one business's fixed name and address for all, and "Unsubscribed" was always Italian. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sellerOf, unsubscribedLanguage } from './public-seller'

it('🔴 the page speaks the language of the mail, then the browser\'s, never a fixed one', () => {
  expect(unsubscribedLanguage('de', 'it-IT,it;q=0.9')).toBe('de')
  expect(unsubscribedLanguage(undefined, 'fr-FR,fr;q=0.9,en;q=0.8')).toBe('fr')
  expect(unsubscribedLanguage('xx', 'pl,es;q=0.5')).toBe('es')
  expect(unsubscribedLanguage(null, null)).toBe('en')
})
it('names a business only when both its name and its address are known', () => {
  expect(sellerOf({ name: 'Shop One', email: 'help@shop-one.example' })).toEqual({ name: 'Shop One', email: 'help@shop-one.example' })
  for (const unknown of [null, undefined, {}, { name: 'Shop One' }, { name: ' ', email: 'a@b.example' }, { name: 'Shop One', email: 'none' }]) expect(sellerOf(unknown)).toBeNull()
})
it('🔴 neither page holds an address of its own', () => {
  for (const page of ['app/unsubscribed/page.tsx', 'app/track/[trackingNumber]/TrackingPageClient.tsx']) {
    expect(readFileSync(join(__dirname, '..', page), 'utf8'), page).not.toMatch(/mailto:[a-z]|[a-z0-9]+@[a-z0-9]+\.[a-z]{2,}/i)
  }
})
