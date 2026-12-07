import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * gh-s4 (glitch hunt ST-2 … ST-6): the product library's lists and the Duplicate window said untrue things.
 * - ST-2: a resync (the shell's 30 s fallback poll while the live stream is down, or a reconnect) means "read everything again"
 *   (shell/live/bus.ts). The 9 lists counted it as one more update: "1 update · Show", "2 updates · Show" … while nothing changed.
 * - ST-3: "N SKUs made" was set inside the page's write and wiped when the write ended: never seen.
 * - ST-4 … ST-6: Duplicate said pictures are not copied (they are), tagged Options "W2b" (a build wave), and left the copied
 *   pictures out of what it made.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it') => JSON.parse(readFileSync(new URL(`../../../messages/${locale}/products.json`, import.meta.url), 'utf8')) as { duplicate: Record<string, any> }
const LISTS = ['styles/list/StylesPage.tsx', 'options/OptionsPage.tsx', 'materials/MaterialsPage.tsx', 'operations/OperationsPage.tsx', 'colours/ColoursPage.tsx', 'sizes/SizesPage.tsx', 'sizes/depth/use-rules.ts', 'sizes/depth/use-poms.ts', 'sizes/templates/TemplatesList.tsx']

describe('gh-s4 — the product library says true things', () => {
  it('ST-2: every list reads again on a resync, never counts it as an update', () => {
    for (const path of LISTS) {
      const source = read(`./${path}`)
      expect(source, path).toMatch(/onReconnect:/)
      expect(source, path).not.toMatch(/onReconnect: \(\) => setUpdates/)
    }
  })

  it('ST-3: "N SKUs made" is said after the write, not inside it', () => {
    const source = read('./styles/record/StyleRecord.tsx')
    const generate = source.slice(source.indexOf('onGenerate:'), source.indexOf('onSkus:'))
    expect(generate).toMatch(/\.then\(\(ok\) => \{\s*if \(ok && made !== null\) setNotice\(\{ key: 'notice\.generated'/)
  })

  it('ST-4 … ST-6: Duplicate copies the pictures and says so; Options carry no build-wave tag (en + it)', () => {
    for (const locale of ['en', 'it'] as const) {
      const duplicate = words(locale).duplicate
      expect(duplicate.always, locale).not.toMatch(/pictures|immagini/i)
      expect(duplicate.later, locale).not.toMatch(/W2b/)
      expect(duplicate.reason.OPTIONS, locale).not.toMatch(/W2b/)
      expect(duplicate.copied.pictures, locale).toBeTruthy()
    }
    expect(read('./styles/duplicate/view/DuplicateDialog.tsx')).toContain("t('duplicate.copied.pictures')")
  })
})
