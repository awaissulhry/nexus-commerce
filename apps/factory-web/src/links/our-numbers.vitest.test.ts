import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'
import type { DesignScreen } from '../lib/design/design-screen'
import { renderView } from '../lib/record-thread/parts/testing'
import { designScreen as documents } from './document/fixtures'
import { designScreen as tracking } from './tracking/fixtures'

/**
 * A customer never reads the office's own numbers (SO-…, SH-…, REP-…): every customer shares those series, so a number of them says how much we
 * sell and ship to the others. An order is named as they count it, a delivery by its delivery note, a repair by their own count of them. Every drawn
 * case of each page, with what a screen reader hears. A drawing shows what the page would show: a made-up number of ours in one is a fault, too.
 */
const SRC = join(import.meta.dirname, '..')
/** Not a customer's: a supplier's portal (our orders to them have our number), and the customs broker, who works with our papers. */
const OTHERS = /^portal\/supplier\/|^links\/(?:po-confirm|broker-pack|job|onboard)\//

function* drawings(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) yield* drawings(join(dir, entry.name))
    else if (entry.name === 'fixtures.ts' || entry.name === 'fixtures.tsx') yield join(dir, entry.name)
  }
}

/** Drawn by the tests that stand beside them, which look for our numbers in every page they draw: no design screen, no case here. */
const DRAWN_BESIDE = ['portal/customer/book/fixtures.ts', 'portal/customer/designers/fixtures.ts', 'portal/customer/packages/fixtures.ts']

/** What a transfer is paid with: our number stands in it, so that the money finds its order. */
const withoutBankReference = (html: string): string => html.replace(/Acconto [^<"]*/g, '')

describe('the pages of a customer', () => {
  const pages = ['portal', 'links', 'shell/links'].flatMap((root) => [...drawings(join(SRC, root))]).filter((file) => !OTHERS.test(relative(SRC, file)))

  it('are all looked at: here, or in their own test', async () => {
    expect(pages.length).toBeGreaterThan(40)
    const without: string[] = []
    for (const file of pages) if (!((await import(/* @vite-ignore */ file)) as { designScreen?: DesignScreen<unknown> }).designScreen?.cases.length) without.push(relative(SRC, file))
    expect(without.sort()).toEqual(DRAWN_BESIDE)
  }, 60_000)

  for (const file of pages.filter((entry) => !DRAWN_BESIDE.includes(relative(SRC, entry)))) {
    it(`${relative(SRC, file)}: no number of our own series`, async () => {
      const { designScreen } = (await import(/* @vite-ignore */ file)) as { designScreen: DesignScreen<unknown> }
      for (const entry of designScreen.cases) expect(ourSeriesIn(withoutBankReference(renderView(designScreen.view as never, entry.model))), entry.id).toBeNull()
    }, 60_000)
  }

  for (const [name, screen] of [['the papers of a delivery', documents], ['follow your order', tracking]] as const) {
    it(`${name}: every place of a name is filled, in both languages`, () => {
      for (const locale of ['it', 'en'] as const) {
        for (const entry of screen.cases) expect(renderView(screen.view as never, entry.model, locale), `${entry.id} ${locale}`).not.toMatch(/\{(?:named|name|number)\}|undefined/)
      }
    })
  }
})
