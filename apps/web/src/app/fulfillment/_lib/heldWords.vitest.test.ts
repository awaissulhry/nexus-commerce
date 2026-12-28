import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PURGE_PERMISSION, comingLater, needsPermission } from './heldWords'

describe('heldWords', () => {
  it('comingLater: alone, or with its reason, one sentence', () => {
    expect(comingLater()).toBe('Coming later.')
    expect(comingLater('  ')).toBe('Coming later.')
    expect(comingLater('the merged label PDF needs a backend')).toBe('Coming later: the merged label PDF needs a backend.')
    expect(comingLater('waits for the Owner.')).toBe('Coming later: waits for the Owner.')
  })

  it('needsPermission: names the permission and the action', () => {
    expect(needsPermission('Manage outbound', 'change the ship queue')).toBe('You need the Manage outbound permission to change the ship queue.')
    expect(needsPermission('Manage outbound', 'send tracking to the channels.')).toBe('You need the Manage outbound permission to send tracking to the channels.')
  })

  // The API lets only `admin.purge` through (apps/api permissions-manifest.ts): a page that asks another right shows a button that ends in a refusal.
  it.each([
    '../inbound/_arrivals/ArrivalsClient.tsx', '../outbound/shipments/_ship/ShipmentsScreen.tsx', '../../products/next/DeletedProducts.tsx',
    '../replenishment/_orders/OrdersClient.tsx', '../../marketing/content/_library/BinView.tsx', '../../orders/_parts/useBulk.tsx',
  ])('delete for good asks its own right: %s', (file) => {
    expect(PURGE_PERMISSION).toBe('admin.purge')
    expect(readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')).toMatch(/(has\(|right: )PURGE_PERMISSION/)
  })
})
