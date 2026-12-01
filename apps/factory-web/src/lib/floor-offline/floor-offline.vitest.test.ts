import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { FLOOR_OFFLINE_NAMESPACE, FloorOfflineLine, waitingCountOf, type FloorOfflineLineProps } from './FloorOfflineLine'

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
  it('the design’s words, en and it, in ONE catalogue of its own', () => {
    expect(FLOOR_OFFLINE_NAMESPACE).toBe('floor-offline')
    expect(CATALOGUE.en['floor-offline']).toEqual({ line: 'No network. Your work is saved on this phone.', wait: 'wait' })
    expect(CATALOGUE.it['floor-offline']).toEqual({ line: 'Nessuna rete. Il tuo lavoro è salvato su questo telefono.', wait: 'in attesa' })
  })

  it('offline: ONE status line — the mark, the words, then the chip “✓ n wait” (the count bold)', () => {
    const html = draw({ online: false, waiting: 3 })
    expect(html.match(/class="fw-fnet"/g)).toHaveLength(1)
    expect(html).toContain('role="status"')
    expect(textOf(html)).toBe('No network. Your work is saved on this phone. 3 wait')
    expect(html).toContain('lucide-wifi-off')
    expect(html).toContain('lucide-check')
    expect(html).toMatch(/<span class="fw-fnet-wait">[\s\S]*<b>3<\/b>[\s\S]*wait<\/span>/)
    expect(html.indexOf('fw-fnet-words')).toBeLessThan(html.indexOf('fw-fnet-wait'))
    expect(textOf(draw({ online: false, waiting: 1 }, 'it'))).toBe('Nessuna rete. Il tuo lavoro è salvato su questo telefono. 1 in attesa')
  })

  it('online: nothing (the design’s fNet draws nothing while the network is there)', () => {
    expect(draw({ online: true, waiting: 4 })).toBe('')
  })

  it('the count: a whole number, never below 0 (nothing waiting still says 0, as the design’s chip)', () => {
    expect([waitingCountOf(2), waitingCountOf(0), waitingCountOf(-1), waitingCountOf(Number.NaN), waitingCountOf(2.7)]).toEqual([2, 0, 0, 0, 2])
    expect(textOf(draw({ online: false, waiting: 0 }))).toBe('No network. Your work is saved on this phone. 0 wait')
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

