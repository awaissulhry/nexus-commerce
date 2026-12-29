import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keepSiteNumber } from '../frame/site-number'
import { AGAIN_SOON_MS, codeMissing, isFloorPath, languageHere, loadAnew, NUMBER, numberNow, SPEAKS } from './here'

/**
 * A page of the floor that broke, or an address that leads nowhere: the red Help and the number to call stand there, in the language of the
 * person, with nothing around it: no provider, no list of words, no answer of a server. (The browser stage floor-head breaks a real page.)
 */
const app = (file: string) => readFileSync(new URL(`../../app/${file}`, import.meta.url), 'utf8')
const source = readFileSync(new URL('./FloorProblem.tsx', import.meta.url), 'utf8')

/** The page as a browser draws it: `useSyncExternalStore` reads the device, not the server's empty one. */
async function drawn({ lang, number, kind = 'broken' }: { readonly lang: string; readonly number: string | null; readonly kind?: 'broken' | 'nowhere' | 'away' }) {
  const kept = new Map<string, string>()
  const localStorage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
  vi.stubGlobal('window', { localStorage })
  vi.stubGlobal('document', { cookie: '', documentElement: { lang: 'it', dataset: { [SPEAKS]: lang } } })
  if (number) keepSiteNumber('device-1', number, localStorage)
  vi.resetModules()
  vi.doMock('react', async (original) => ({ ...(await original<typeof import('react')>()), useSyncExternalStore: (_: unknown, here: () => unknown) => here() }))
  const { FloorProblem } = await import('./FloorProblem')
  return renderToStaticMarkup(createElement(FloorProblem, { kind, onRetry: () => undefined }))
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.doUnmock('react')
  vi.resetModules()
})

describe("the floor's own page for a page that broke", () => {
  it.each([
    ['en', 'ltr', 'Something went wrong.', 'Go on', 'Try again', 'Help', 'Call 118 first.'],
    ['it', 'ltr', 'Qualcosa non è andato.', 'Avanti', 'Riprova', 'Aiuto', 'Prima chiama il 118.'],
    ['ur', 'rtl', 'کچھ غلط ہو گیا۔', 'آگے چلیں', 'دوبارہ کوشش کریں', 'مدد', 'پہلے 118 پر فون کریں۔'],
  ])('%s: the red Help, the number, one press to go on', async (lang, dir, title, goOn, again, help, call) => {
    const html = await drawn({ lang, number: '118' })
    expect(html).toContain(`lang="${lang}" dir="${dir}"`)
    for (const words of [title, goOn, again, call]) expect(html).toContain(words)
    expect(html).toMatch(new RegExp(`<a class="fw-broke-help" href="/floor/help">.*${help}</a>`))
    expect(html).toMatch(/<a class="fw-broke-on" href="\/floor">/)
    expect(html).toMatch(/<a class="fw-broke-call" href="tel:118"/)
    expect(html).not.toMatch(/\{\w+\}/)
  })

  it('there is always a number to press: the one the pages showed now, else the kept one, else the one every phone knows', async () => {
    expect(await drawn({ lang: 'en', number: null })).toMatch(/Call 112 first\.[\s\S]*href="tel:112"/)
    const localStorage = { getItem: () => JSON.stringify({ deviceId: 'device-1', number: '118' }), setItem: () => undefined }
    vi.stubGlobal('window', { localStorage })
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    expect(numberNow()).toBe('118')
    // The office changed it in the shift: every page of this visit shows the new one, and so does this.
    vi.stubGlobal('document', { documentElement: { dataset: { [NUMBER]: '1122' } } })
    expect(numberNow()).toBe('1122')
    vi.stubGlobal('document', undefined)
    expect(numberNow()).toBe('112')
  })

  it('an address that leads nowhere: the same page, with nothing to try again', async () => {
    const html = await drawn({ lang: 'it', number: '118', kind: 'nowhere' })
    expect(html).toContain('Questa pagina non si apre qui.')
    expect(html).not.toContain('Riprova')
    for (const part of ['fw-broke-help', 'fw-broke-on', 'tel:118']) expect(html).toContain(part)
  })

  it('needs nothing that may be the broken thing', () => {
    const from = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1])
    expect(from).toEqual(['react', '@nexus/factory-domain/safety/incidents/emergency', '../../../messages/en/floor-problem.json', '../../../messages/it/floor-problem.json', '../../../messages/ur/floor-problem.json', '../../lib/i18n/locales', './here'])
    expect(source).not.toMatch(/useContext|useT\(|fetch\(|next\//)
  })

  it('stands wherever the floor can break: a page, the app around it, the root, an unknown address', () => {
    const broke = "<FloorProblem kind={codeMissing(error) ? 'away' : 'broken'} onRetry={reset} />"
    expect(app('(floor)/error.tsx')).toContain(broke)
    expect(app('error.tsx')).toContain(`if (isFloorPath(path)) return ${broke}`)
    expect(app('not-found.tsx')).toMatch(/isFloorPath\(path\)\) return <FloorProblem kind="nowhere"/)
    expect(app('global-error.tsx')).toMatch(/isFloorPath\(window\.location\.pathname\)\)/)
    expect(app('global-error.tsx')).toContain(broke)
    expect(['/floor', '/floor/basket/SEED-BN-0002', '/floor?x=1'].map(isFloorPath)).toEqual([true, true, true])
    expect(['/floors', '/w/SCA/floor', '/', null].map(isFloorPath)).toEqual([false, false, false, false])
  })

  it('speaks the language the floor spoke; before it did, the one this device was used in last; and never fails', () => {
    vi.stubGlobal('document', { cookie: 'factory_locale=ur', documentElement: { lang: 'it', dataset: {} } })
    expect(languageHere()).toBe('ur')
    vi.stubGlobal('document', { cookie: 'factory_locale=ur', documentElement: { lang: 'it', dataset: { [SPEAKS]: 'en' } } })
    expect(languageHere()).toBe('en')
    vi.stubGlobal('document', undefined)
    expect(languageHere()).toBe('en')
  })
})

describe('the code of a page did not come', () => {
  it('that is no broken page: every bundler\'s words for it are known, and nothing else is taken for it', () => {
    for (const error of [{ name: 'ChunkLoadError', message: 'x' }, { name: 'Error', message: 'Failed to load chunk /_next/static/chunks/a.js from module 1' }, { name: 'TypeError', message: 'Failed to fetch dynamically imported module: https://x/y.js' }, { name: 'TypeError', message: 'Importing a module script failed.' }]) expect(codeMissing(error), error.message).toBe(true)
    for (const error of [{ name: 'TypeError', message: 'Cannot read properties of undefined' }, { name: 'Error', message: 'Failed to fetch' }, null, undefined]) expect(codeMissing(error)).toBe(false)
  })

  it('it is loaded anew once, and not for ever', () => {
    const kept = new Map<string, string>()
    let loads = 0
    const page = { sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }, location: { reload: () => void loads++ } }
    const now = 1_800_000_000_000
    expect([loadAnew(now, page), loadAnew(now + 5_000, page), loadAnew(now + AGAIN_SOON_MS + 1, page), loads]).toEqual([true, false, true, 2])
    expect(loadAnew(now, { ...page, sessionStorage: { getItem: () => { throw new Error('no') }, setItem: () => undefined } })).toBe(false)
  })

  it('the page says no network, and nothing went wrong', async () => {
    const html = await drawn({ lang: 'it', number: '118', kind: 'away' })
    expect(html).toContain('Ora non c’è rete.')
    expect(html).toContain('torna da sola')
    expect(html).not.toContain('Qualcosa non è andato')
    expect(html).toMatch(/href="tel:118"/)
    expect(app('(floor)/error.tsx')).toContain("codeMissing(error) ? 'away' : 'broken'")
  })
})
