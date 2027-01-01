import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../lib/record-thread/parts/testing'
import { OfficeTiles } from '../../../../lib/orders-sheet/view/OfficeCards'
import { TILE_LOOK } from '../../../sales/orders/list/office-sheet/tile-look'
import { NOT_COUNTED, todayTilesOf } from './model'

/** Today while it is read: the numbers and "Needs you" have their place, so what stands under them stays where it is. */
describe('Today, while it is read', () => {
  it('the six tiles are doors from the first moment, without a number', () => {
    const tiles = todayTilesOf(NOT_COUNTED, '/w/demo', true).map((tile) => ({ key: tile.id, count: tile.count, counting: true, label: tile.id, icon: TILE_LOOK[tile.id].icon, tone: TILE_LOOK[tile.id].tone, href: tile.href }))
    const html = render(createElement(OfficeTiles, { label: 'Orders', tiles }))
    expect(html.match(/<a class="fw-oc-tile /g)).toHaveLength(6)
    expect(html.match(/fw-oc-tile-n is-counting" aria-busy="true"/g)).toHaveLength(6)
    expect(html).not.toMatch(/fw-oc-tile-n">0</)
    expect(html).toContain('href="/w/demo/sales/orders?life=production"')
  })

  it('the page draws them so, and grey rows in the place of "Needs you"', () => {
    const page = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(page).toContain("first.status === 'ready' ? first.value.tiles : NOT_COUNTED")
    expect(page).toContain("counting: first.status === 'loading'")
    expect(page).toMatch(/\{!settled \? \([^]*?<div className="fw-onow-comes" role="status" aria-busy="true" aria-label=\{t\('orders\.reading'\)\}>\s+\{firstNeeds \? <FirstRead \/> : null\}\s+\{\[0, 1, 2, 3\]\.map\(\(row\) => \(\s+<Skeleton key=\{row\} height=\{112\} \/>/)
  })

  it('what stands under "Needs you" comes with it, where they stand under each other; beside each other none waits', () => {
    const page = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const firstNeeds = useFirstReads(!settled)')
    expect(page).toContain("orders ? 'fw-onow-parts fw-stand-still' : 'fw-onow-one'")
    expect(readFileSync(new URL('./orders-now.css', import.meta.url), 'utf8')).toMatch(/@container fw-onow \(min-width: 900px\) \{\s+\.fw-onow-parts \{[^}]*--fw-still: 0s;/)
  })
})
