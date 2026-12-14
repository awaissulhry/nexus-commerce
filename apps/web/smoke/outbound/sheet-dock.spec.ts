/**
 * Outbound v2 sweep — the sheet pages dock their grid under the pinned band (Owner D15 + D16, 2026-12-08/09; the product
 * studio sheet is the reference). On every Outbound / Orders page whose grid has content above it (`GridCard dock`):
 *
 *   1440 × 900  scroll the page to its end: the band stays where it was (y stable), the card's top meets the band's
 *               bottom, the grid's column header sits inside the card right under its toolbar, the card is the viewport
 *               below the band (± 2 px; the viewport's page area ends above the shell's Ask AI strip, R11), it runs edge to edge in the main content (no side gutter), no sideways scroll.
 *   390 × 844   the cards, never the docked grid; the band stays pinned while the page scrolls; no sideways scroll; every
 *               DS control a 44 px target (round 2, L3).
 *
 * Shots (light and dark, top and scrolled, both sizes) go to $SHEET_DOCK_SHOTS when it is set.
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts smoke/outbound/sheet-dock.spec.ts
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme, type ThemeMode } from './_fixtures/test'
import { WORKSPACE } from './_fixtures/env'

const SHOTS = process.env.SHEET_DOCK_SHOTS

const PAGES: { name: string; path: string }[] = [
  { name: 'ship-queue', path: outbound('') },
  { name: 'shipments', path: outbound('/shipments') },
  { name: 'tracking', path: outbound('/tracking') },
  // Picked, not To pick: an empty To pick after picks today is the earned "All picked" end state (no grid, board O11),
  // which earlier specs leave behind when they pick every parcel. Picked always docks its grid (rows or its empty state).
  { name: 'pick-lists', path: outbound('/pick-list?status=picked') },
  { name: 'pick-batches', path: outbound('/pick-list?status=batches') },
  { name: 'pack', path: outbound('/pack') },
  // FBA Shipments is a lane board (O25) and the Run log a table of runs (F06): no grid to dock.
  { name: 'fba-skus', path: outbound('/fba?view=skus') },
  { name: 'mcf', path: outbound('/mcf') },
  { name: 'removals', path: outbound('/removals') },
  // Round 2 (L1): every grid page with content above its grid docks, the settings and the run log too.
  { name: 'rules', path: outbound('/rules') },
  { name: 'routing', path: outbound('/routing') },
  { name: 'routing-log', path: outbound('/routing?tab=log') },
  { name: 'orders', path: `/w/${WORKSPACE}/orders` },
]

interface Geometry {
  bandTop: number; bandBottom: number
  cardTop: number; cardBottom: number; cardHeight: number; cardLeft: number; cardRight: number
  headerTop: number | null; toolbarBottom: number | null
  mainLeft: number; mainRight: number; mainBottom: number
  viewport: number; scrollTop: number; pageOverflowX: number; mainOverflowX: number
}

/** The band, the docked card and the main scroller, measured where they are now. */
function measure(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const band = document.querySelector('.nds-area-frame-band')!.getBoundingClientRect()
    const cardEl = document.querySelector('.nds-grid-card-dock')!
    const card = cardEl.getBoundingClientRect()
    const header = cardEl.querySelector('.ag-header')?.getBoundingClientRect() ?? null
    const toolbar = cardEl.querySelector(':scope > .nds-toolbar')?.getBoundingClientRect() ?? null
    const main = cardEl.closest('main')!
    const box = main.getBoundingClientRect()
    const root = document.scrollingElement!
    return {
      bandTop: band.top, bandBottom: band.bottom,
      cardTop: card.top, cardBottom: card.bottom, cardHeight: card.height, cardLeft: card.left, cardRight: card.right,
      headerTop: header?.top ?? null, toolbarBottom: toolbar?.bottom ?? null,
      mainLeft: box.left + main.clientLeft, mainRight: box.left + main.clientLeft + main.clientWidth, mainBottom: box.top + main.clientTop + main.clientHeight,
      viewport: window.innerHeight, scrollTop: main.scrollTop,
      pageOverflowX: root.scrollWidth - root.clientWidth, mainOverflowX: main.scrollWidth - main.clientWidth,
    }
  })
}

async function scrollMain(page: Page, to: 'top' | 'end') {
  await page.evaluate((where) => {
    const main = document.querySelector('.nds-area-frame-band')!.closest('main')!
    main.scrollTo({ top: where === 'top' ? 0 : main.scrollHeight, behavior: 'instant' })
  }, to)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

async function shot(page: Page, name: string, size: string, mode: ThemeMode, where: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}-${size}-${mode}-${where}.png`) })
}

test.describe('Sheet pages dock their grid under the pinned band @outbound', () => {
  test.describe('1440', () => {
    test.use({ viewport: DESKTOP })
    for (const { name, path } of PAGES) {
      test(`${name}: the band stays, the card docks under it and fills the viewport, edge to edge`, async ({ page }) => {
        await theme(page, 'light')
        await page.goto(path)
        await expectTheme(page, 'light')
        const card = page.locator('.nds-grid-card-dock')
        await expect(card).toHaveCount(1)
        // The dock is measured after the first paint: wait until the card is the viewport below the band.
        await expect.poll(async () => { const g = await measure(page); return Math.abs(g.cardHeight - (g.mainBottom - g.bandBottom)) }).toBeLessThanOrEqual(2)
        await expect(card.locator('.ag-header').or(card.locator('.nds-empty')).first()).toBeVisible()
        const top = await measure(page)
        await shot(page, name, '1440', 'light', 'top')

        await scrollMain(page, 'end')
        const end = await measure(page)
        await shot(page, name, '1440', 'light', 'scrolled')
        const row = { page: name, bandTop: end.bandTop, bandBottom: end.bandBottom, cardTop: end.cardTop, headerTop: end.headerTop, cardHeight: end.cardHeight, viewport: end.viewport, scrollAreaBottom: end.mainBottom, visibleBelowBand: end.mainBottom - end.bandBottom, gutterLeft: end.cardLeft - end.mainLeft, gutterRight: end.mainRight - end.cardRight, scrolled: end.scrollTop }
        test.info().annotations.push({ type: 'geometry', description: JSON.stringify(row) })
        console.log(`GEOMETRY ${JSON.stringify(row)}`)

        expect(end.bandTop, 'the band stays pinned').toBeCloseTo(top.bandTop, 0)
        expect(Math.abs(end.cardTop - end.bandBottom), 'the card meets the band').toBeLessThanOrEqual(2)
        // The viewport's page area ends at the scroll container's bottom: the shell keeps the strip under it for Ask AI (R11).
        expect(Math.abs(end.cardBottom - end.mainBottom), 'the card ends where the page area ends').toBeLessThanOrEqual(2)
        expect(Math.abs(end.cardHeight - (end.mainBottom - end.bandBottom)), 'card height = viewport page area − band').toBeLessThanOrEqual(2)
        if (end.headerTop !== null && end.toolbarBottom !== null) {
          expect(Math.abs(end.headerTop - end.toolbarBottom), 'the column header sits right under the toolbar').toBeLessThanOrEqual(2)
        }
        expect(Math.abs(end.cardLeft - end.mainLeft), 'no gutter on the left').toBeLessThanOrEqual(1)
        expect(Math.abs(end.mainRight - end.cardRight), 'no gutter on the right').toBeLessThanOrEqual(1)
        expect(end.pageOverflowX, 'no sideways page scroll').toBeLessThanOrEqual(0)
        expect(end.mainOverflowX, 'no sideways scroll in main').toBeLessThanOrEqual(0)

        // Dark: the same layout (shots only).
        if (SHOTS) {
          await theme(page, 'dark') // runs after the light init script on the reload, so dark wins
          await page.reload()
          await expectTheme(page, 'dark')
          await expect(card).toHaveCount(1)
          await shot(page, name, '1440', 'dark', 'top')
          await scrollMain(page, 'end')
          await shot(page, name, '1440', 'dark', 'scrolled')
        }
      })
    }
  })

  test.describe('390', () => {
    test.use({ viewport: PHONE })
    for (const { name, path } of PAGES) {
      test(`${name}: cards, no docked grid, the band pinned, no sideways scroll`, async ({ page }) => {
        await theme(page, 'light')
        await page.goto(path)
        await expectTheme(page, 'light')
        await expect(page.locator('.nds-area-frame-band')).toBeVisible()
        await page.waitForTimeout(1500)
        await expect(page.locator('.nds-grid-card-dock')).toHaveCount(0)
        const read = () => page.evaluate(() => {
          const bandEl = document.querySelector('.nds-area-frame-band')!
          const main = bandEl.closest('main')!
          const root = document.scrollingElement!
          return { bandTop: bandEl.getBoundingClientRect().top, scrollTop: main.scrollTop, pageOverflowX: root.scrollWidth - root.clientWidth, mainOverflowX: main.scrollWidth - main.clientWidth }
        })
        const top = await read()
        await shot(page, name, '390', 'light', 'top')
        await scrollMain(page, 'end')
        const end = await read()
        await shot(page, name, '390', 'light', 'scrolled')
        console.log(`PHONE ${JSON.stringify({ page: name, bandTop: end.bandTop, scrolled: end.scrollTop, overflowX: Math.max(end.pageOverflowX, end.mainOverflowX) })}`)
        expect(end.bandTop, 'the band stays pinned').toBeCloseTo(top.bandTop, 0)
        expect(end.pageOverflowX, 'no sideways page scroll').toBeLessThanOrEqual(0)
        expect(end.mainOverflowX, 'no sideways scroll in main').toBeLessThanOrEqual(0)
        // Round 2 (L3, R9): every DS control on the page is a 44 px target (AreaFrame phoneTouch); a word in a sentence
        // (inline) and a control the page hides are left out.
        const small = await page.evaluate(() => {
          const main = document.querySelector('.nds-area-frame')!
          const parts = '.nds-btn:not(.inline), .nds-field, .nds-select select, .nds-listbox-btn, .nds-ms-btn, .nds-tab, .nds-seg-opt, .nds-fchip, .nds-pgbtn, .nds-nstep'
          return [...main.querySelectorAll<HTMLElement>(parts)]
            .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' })
            .filter((el) => el.getBoundingClientRect().height < 43.5)
            .map((el) => `${el.className.split(' ')[0]} "${(el.textContent ?? el.getAttribute('aria-label') ?? '').trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().height)}px`)
        })
        expect(small, 'phone tap targets under 44 px').toEqual([])
        if (SHOTS) {
          await theme(page, 'dark') // runs after the light init script on the reload, so dark wins
          await page.reload()
          await expectTheme(page, 'dark')
          await page.waitForTimeout(1500)
          await shot(page, name, '390', 'dark', 'top')
          await scrollMain(page, 'end')
          await shot(page, name, '390', 'dark', 'scrolled')
        }
      })
    }
  })
})
