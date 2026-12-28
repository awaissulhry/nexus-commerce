/** Every page of the app has controls a thumb can hit; the ads console and the fleet keep their own sizes. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasPhoneSizes } from './phoneSizes'

describe('phone sizes', () => {
  it('for every page of the app, also the ones that never asked', () => {
    for (const path of ['/', '/products', '/products/p1/edit/studio', '/bulk-operations/history', '/listings/publish-status', '/catalog/categories', '/marketing/reviews/amazon', '/marketing/calendar', '/settings/pim/attributes', '/reconciliation']) expect(hasPhoneSizes(path)).toBe(true)
  })
  it('not for the ads console and the fleet', () => {
    for (const path of ['/marketing/ads', '/marketing/ads/campaigns/1', '/settings/advertising', '/fleet', '/fleet/workers']) expect(hasPhoneSizes(path)).toBe(false)
  })
  it('both frames of the app and the pages outside it wear the class; nothing changes above 760 px', () => {
    const read = (path: string) => readFileSync(join(process.cwd(), 'src', path), 'utf8')
    const shell = read('components/layout/AppShell.tsx')
    expect(shell.match(/\$\{sizes\}/g)).toHaveLength(2)
    expect(shell.match(/<PhoneTouchProvider value=\{phone\}>/g)).toHaveLength(2)
    expect(read('app/_outside/OutsideFrame.tsx')).toContain('PHONE_TOUCH_CLASS')
    const css = read('app/_shared/phone-touch.css').replace(/\/\*[\s\S]*?\*\//g, '').trim()
    expect(css.startsWith('@media (max-width: 760px) {')).toBe(true)
    expect((css.match(/@media \(max-width: (\d+)px\)/g) ?? []).every((m) => Number(m.match(/\d+/)![0]) <= 760)).toBe(true)
    expect(css.match(/@media/g)).toHaveLength(css.match(/@media \(max-width: \d+px\)/g)!.length)
  })
})
