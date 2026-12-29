import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * A sentence that sends a person to a page names it as the menu does. The office's first area is "Today" ("Oggi"): "Home › Approvals"
 * is a page nobody finds. The floor's and the portal's own Home have no page under them, so no sentence says "Home ›" at all.
 */
const FOLDER = new URL('../../../messages/', import.meta.url)

describe('a page is named as the menu names it', () => {
  for (const locale of ['en', 'it'] as const) {
    it(`${locale}: nobody is sent to "Home › …"`, () => {
      const menu = JSON.parse(readFileSync(new URL(`${locale}/shell.json`, FOLDER), 'utf8')) as { nav: { home: { area: string } } }
      expect(menu.nav.home.area).toBe(locale === 'en' ? 'Today' : 'Oggi')
      const wrong = readdirSync(new URL(`${locale}/`, FOLDER)).filter((file) => readFileSync(new URL(`${locale}/${file}`, FOLDER), 'utf8').includes('Home › '))
      expect(wrong).toEqual([])
    })
  }
})
