import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor, URDU } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { FloorWordsProvider } from '../floor-words/provider'
import { FLOOR_OFFLINE_NAMESPACE, floorDeviceOf, FloorOfflineLine, waitingCountOf, type FloorOfflineLineProps } from './FloorOfflineLine'

/**
 * owr-b-32 32.5 (look S5 W-84 (1)) — the floor's "no network" foot line as the design draws it (prototype js/fplus.js:103 `fNet`, words
 * fplus.js:14, css/v2.css:1157 `.fnet`, :304-305 `.fstate`, :12 `.t-yellow`): ONE line, the no-network mark, "No network. Your work is saved
 * on this phone." and a yellow chip "✓ n wait"; nothing while the network is there. Written, run at the end (Owner rule).
 */
const draw = (props: FloorOfflineLineProps, locale: 'en' | 'it' = 'en'): string =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [FLOOR_OFFLINE_NAMESPACE]), children: createElement(FloorOfflineLine, props) }))
const textOf = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const css = readFileSync(new URL('./floor-offline.css', import.meta.url), 'utf8')
const ruleOf = (selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
}

describe('owr-b-32 32.5 — the floor’s no-network foot line', () => {
  it('the design’s words, en and it, in ONE catalogue of its own (fix round 21 Dec, FR-4: one line per device)', () => {
    expect(FLOOR_OFFLINE_NAMESPACE).toBe('floor-offline')
    expect(CATALOGUE.en['floor-offline']).toEqual({
      'line.phone': 'No network. Your work is saved on this phone.',
      'line.tablet': 'No network. Your work is saved on this tablet.',
      'line.device': 'No network. Your work is saved on this device.',
      wait: 'wait',
    })
    expect(CATALOGUE.it['floor-offline']).toEqual({
      'line.phone': 'Nessuna rete. Il tuo lavoro è salvato su questo telefono.',
      'line.tablet': 'Nessuna rete. Il tuo lavoro è salvato su questo tablet.',
      'line.device': 'Nessuna rete. Il tuo lavoro è salvato su questo dispositivo.',
      wait: 'in attesa',
    })
  })

  it('offline: ONE status line — the mark, the words, then the chip “✓ n wait” (the count bold)', () => {
    const html = draw({ online: false, waiting: 3, device: 'phone' })
    expect(html.match(/class="fw-fnet"/g)).toHaveLength(1)
    expect(html).toContain('role="status"')
    expect(textOf(html)).toBe('No network. Your work is saved on this phone. 3 wait')
    expect(html).toContain('lucide-wifi-off')
    expect(html).toContain('lucide-check')
    expect(html).toMatch(/<span class="fw-fnet-wait">[\s\S]*<b>3<\/b>[\s\S]*wait<\/span>/)
    expect(html.indexOf('fw-fnet-words')).toBeLessThan(html.indexOf('fw-fnet-wait'))
    expect(textOf(draw({ online: false, waiting: 1, device: 'phone' }, 'it'))).toBe('Nessuna rete. Il tuo lavoro è salvato su questo telefono. 1 in attesa')
  })

  it('online: nothing (the design’s fNet draws nothing while the network is there)', () => {
    expect(draw({ online: true, waiting: 4, device: 'tablet' })).toBe('')
  })

  it('the count: a whole number, never below 0 (nothing waiting still says 0, as the design’s chip)', () => {
    expect([waitingCountOf(2), waitingCountOf(0), waitingCountOf(-1), waitingCountOf(Number.NaN), waitingCountOf(2.7)]).toEqual([2, 0, 0, 0, 2])
    expect(textOf(draw({ online: false, waiting: 0, device: 'phone' }))).toBe('No network. Your work is saved on this phone. 0 wait')
  })

  it('the look: the design’s numbers, DS tokens only (v2.css:1157, :304-305, :12)', () => {
    const line = ruleOf('.fw-fnet')
    for (const part of ['display: flex;', 'align-items: center;', 'gap: 10px;', 'padding: 8px 12px;', 'border-top: 2px solid var(--nds-warning-border);', 'background: var(--nds-warning-soft);', 'color: var(--nds-warning-text);', 'font-size: 15px;', 'font-weight: 700;']) expect(line, part).toContain(part)
    expect(ruleOf('.fw-fnet-icon')).toMatch(/width: 24px;\s*height: 24px;/)
    const chip = ruleOf('.fw-fnet-wait')
    for (const part of ['gap: 6px;', 'min-height: 30px;', 'padding: 0 12px;', 'border-radius: var(--nds-radius-pill);', 'background: var(--nds-grid-tone-yellow-bg);', 'color: var(--nds-grid-tone-yellow-fg);', 'white-space: nowrap;']) expect(chip, part).toContain(part)
    expect(ruleOf('.fw-fnet-wait > svg')).toMatch(/width: 18px;\s*height: 18px;/)
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})

// owr-b-34 (S5 look7): in dark the top edge is the design's dark yellow rule — the nearest DS token (the grid's yellow rule), never the
// light warning border the DS keeps in dark
describe('owr-b-34 — the foot line\'s top edge in dark', () => {
  it('dark: the grid\'s yellow rule; light unchanged; tokens only', () => {
    const css = readFileSync(new URL('./floor-offline.css', import.meta.url), 'utf8')
    expect(css).toMatch(/:root\.dark \.fw-fnet \{\s*border-top-color: var\(--nds-grid-tone-yellow-rule\);\s*\}/)
    expect(css).toContain('border-top: 2px solid var(--nds-warning-border);')
  })
})


/**
 * Fix round 21 Dec (FR-4, R3 #11): the line said "saved on this phone" on every tablet. It now says what the device is — from the device's
 * own mode and kind, never the frame's `phone` (a production station's tablet draws the phone's frame too, owr-s5-4).
 */
describe('FR-4 R3 #11 — the no-network line says this tablet or this phone', () => {
  it('the device: a personal phone (mode PHONE) or a handheld is a phone; a tablet a tablet; a PC or unknown "this device"', () => {
    expect(floorDeviceOf({ mode: 'PHONE', kind: 'TABLET' })).toBe('phone')
    expect(floorDeviceOf({ mode: 'STATION', kind: 'HANDHELD' })).toBe('phone')
    expect(floorDeviceOf({ mode: 'STATION', kind: 'TABLET' })).toBe('tablet')
    expect(floorDeviceOf({ mode: 'LINE', kind: 'TABLET' })).toBe('tablet')
    expect(floorDeviceOf({ mode: 'STATION', kind: 'PC' })).toBe('device')
    expect(floorDeviceOf({ mode: 'STATION', kind: null })).toBe('device')
    expect(floorDeviceOf(null)).toBe('device')
  })

  const words = (device: FloorOfflineLineProps['device'], locale: 'en' | 'it') => textOf(draw({ online: false, waiting: 2, device }, locale))
  it('en and it: tablet → "this tablet", phone → "this phone", else "this device"', () => {
    expect(words('tablet', 'en')).toBe('No network. Your work is saved on this tablet. 2 wait')
    expect(words('phone', 'en')).toBe('No network. Your work is saved on this phone. 2 wait')
    expect(words('device', 'en')).toBe('No network. Your work is saved on this device. 2 wait')
    expect(words('tablet', 'it')).toBe('Nessuna rete. Il tuo lavoro è salvato su questo tablet. 2 in attesa')
    expect(words('phone', 'it')).toBe('Nessuna rete. Il tuo lavoro è salvato su questo telefono. 2 in attesa')
    expect(words('tablet', 'en')).not.toContain('phone')
  })

  it('ur: its own words per device (the floor\'s Urdu, never the English)', () => {
    expect(URDU['floor-offline']?.['line.tablet']).toContain('ٹیبلٹ')
    expect(URDU['floor-offline']?.['line.phone']).toContain('فون')
    expect(URDU['floor-offline']?.['line.tablet']).not.toContain('فون')
    const ur = renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', [FLOOR_OFFLINE_NAMESPACE]), children: createElement(FloorOfflineLine, { online: false, waiting: 1, device: 'tablet' }) })))
    // the floor's two-line label: the Urdu, and the English under it — both say tablet, neither phone
    expect(ur).toContain('ٹیبلٹ')
    expect(ur).not.toContain('فون')
    expect(ur).not.toContain('this phone')
  })

  it('the frame passes the device\'s word from its mode and kind (FloorApp), never from `phone`', () => {
    const app = readFileSync(new URL('../../floor/FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain('const word = floorDeviceOf({ mode: me?.device.mode ?? device?.device.mode ?? null, kind: device?.device.kind ?? null })')
    expect(app).toContain('device: word,')
    const view = readFileSync(new URL('../../floor/frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("<FloorOfflineLine online={reachable} waiting={frame.pending} device={frame.device ?? 'device'} />")
  })
})
