import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../lib/i18n/messages'
import { dayOf } from '../lib/record-thread/parts/time'
import { senderTone } from '../lib/record-thread/parts/tones'
import { message, NOW } from './chat/fixtures'
import { FLOOR_TONES, floorToneOf, quoteLinkOf, rowModelOf, senderKeyOf, type ChatWords } from './chat/model'

/**
 * owr-s5-24 — the floor's look round 4 rest (look/S5.md rows named per block). Written, run at the end (Owner rule "checks only at the
 * end"). Made-up codes and names only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('step 2 — Find\'s marked word on YELLOW, as the prototype (S5-3b; P v2.css:694 `.cd-row mark{background:#fde68a}`)', () => {
  const css = src('./chat/chat.css')

  it('the found word: a yellow ground (DS signal yellow + white) with the darkest grey text, round 3 px — in light and dark alike', () => {
    expect(css).toContain('.fw-fchat-hit mark {\n  padding: 0 1px;\n  border-radius: 3px;\n  background: color-mix(in srgb, var(--nds-signal-yellow-dark) 55%, var(--nds-white));\n  color: var(--nds-grey-900);\n}')
  })

  it('never the warning\'s peach, and no raw colour in the chat\'s sheet', () => {
    expect(css).not.toMatch(/\.fw-fchat-hit mark \{[^}]*--nds-warning-soft/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

describe('step 3 — the Office bubble\'s face and name BLUE, as the prototype (S5-4 (2); P/core.js:448 Office `tone:\'blue\'`)', () => {
  const words: ChatWords = { t: createTranslator('en', catalogueFor('en', 'floor-chat', 'office')), locale: 'en', today: dayOf(NOW) }

  it('an Office message\'s bubble: the "O" face and the name in blue — never the tone its key hashes to', () => {
    const row = rowModelOf(message(1, { face: 'OFFICE', text: 'The zips come at two.' }), false, words)
    expect(row).toMatchObject({ who: 'Office', face: 'Office', tone: 'blue' })
    expect(floorToneOf('OFFICE', null, false)).toBe('blue')
    expect(FLOOR_TONES.get(senderKeyOf('OFFICE', null, false))).toBe('blue')
  })

  it('everybody else keeps the shared tone of their key; the nameless floor stays slate; my own message is mine', () => {
    expect(floorToneOf('WORKER', 'Omar Demo', false)).toBe(senderTone('worker:Omar Demo'))
    expect(floorToneOf('YOU', null, false)).toBe(senderTone('you'))
    expect(rowModelOf(message(2, { face: 'FLOOR', text: 'Hi' }), false, words).tone).toBe('slate')
    expect(rowModelOf(message(3, { face: 'WORKER', name: 'Omar Demo', text: 'Hi' }), false, words).tone).toBe(senderTone('worker:Omar Demo'))
  })

  it('a quote of the Office\'s words is blue too (the feed passes FLOOR_TONES to the shared row); a found Office message\'s face too', () => {
    const quote = quoteLinkOf({ id: 'm-1', face: 'OFFICE', name: null, kind: 'TEXT', text: 'Two zips.', erased: false }, NOW, words.t)
    expect(FLOOR_TONES.get(quote.senderKey!)).toBe('blue')
    const view = src('./chat/view/Conversation.tsx')
    expect(view).toContain('const FEED_CONTEXT = { tones: FLOOR_TONES }')
    expect(view).toContain('context={FEED_CONTEXT}')
    expect(view).toContain('tone={floorToneOf(hit.face, hit.name, hit.own)}')
    expect(view).not.toContain('senderTone(')
  })
})

describe('steps 10 + 10b — the pressed @ in the floor chat: the prototype\'s look straight on DS tokens, no chip re-point (S5-5 (1); BASE\'s pin)', () => {
  const css = src('./chat/chat.css')

  it('P v2.css:802-803 `.rbtn[aria-pressed="true"]`: the primary\'s soft ground, the primary\'s line and colour, a 3 px soft ring', () => {
    expect(css).toContain(".fw-fchat .fw-rt-composer .fw-rt-cx-row > .fw-rt-clip .nds-btn.fw-fchat-atb[aria-pressed='true'] {\n  border-color: var(--nds-primary);\n  background: var(--nds-primary-soft);\n  color: var(--nds-primary);\n  box-shadow: 0 0 0 3px var(--nds-primary-soft);\n}")
  })

  it('the floor chat\'s sheet never names the DS chip\'s pressed variables (only the portal and the office kit re-point them)', () => {
    expect(css).not.toContain('--nds-fchip-on-')
  })
})

describe('step 4 — the floor chain\'s lots: a DARK size chip in dark too, and the lots in columns of at least 340 px (W-8 (5) (6))', () => {
  const board = src('./board/board.css')
  const pictures = src('./chains/chain-pictures.css')
  const ruleOf = (sheet: string, selector: string): string => sheet.slice(sheet.indexOf(`${selector} {`), sheet.indexOf('}', sheet.indexOf(`${selector} {`)))

  it('(5) the size chip: the chrome\'s dark ground and a white letter (P `.szbig`), never the text colour that turns light in dark', () => {
    const chip = ruleOf(board, '.fw-fc-size')
    expect(chip).toContain('background: var(--nds-chrome-bg);')
    expect(chip).toContain('color: var(--nds-white);')
    expect(chip).not.toContain('background: var(--nds-text);')
  })

  it('(6) on a tablet or a PC the lots auto-fill columns of at least 340 px, one class above board.css\'s auto-fit (any load order)', () => {
    const wide = pictures.slice(pictures.indexOf('@container nds-floor-frame (min-width: 720px) {'))
    expect(wide).toContain('.fw-fc > .fw-fc-lots {\n    grid-template-columns: repeat(auto-fill, minmax(min(21.25rem, 100%), 1fr));')
    // the phone's one column stays board.css's, outside the rule; the chain's list sits right under the chain (`.fw-fc`)
    expect(ruleOf(board, '.fw-fc-lots')).toContain('grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));')
    const view = src('./chains/view/ChainView.tsx')
    expect(view).toContain('<div className="fw-floor-stack fw-fb fw-fc">')
    expect(view.indexOf('<ul className="fw-fc-lots">')).toBeGreaterThan(view.indexOf('<div className="fw-floor-stack fw-fb fw-fc">'))
  })
})

describe('step 5 — the design window: a plain "Close" with no icon (whole width on a phone), the sheet\'s tables at P\'s type (W-82 (3d) (3e))', () => {
  const view = src('./basket/design/view/DesignWindowView.tsx')
  const css = src('./basket/design/design.css')

  it('(3d) the foot is ONE plain Close: the floor\'s small (48) secondary button, its word only — no ×, no action bar', () => {
    expect(view).toContain('<FloorButton size="sm" variant="secondary" className="fw-fd-close" onClick={() => onAction({ type: \'close\' })}>\n      {tb(\'steps.close\')}\n    </FloorButton>')
    expect(view).toContain('footer={close}>')
    expect(view).not.toMatch(/icon=\{<X \/>\}/)
    expect(view).not.toContain('FloorActionBar')
  })

  it('(3d) at the end on a tablet or a PC (the DS foot), the whole width on a phone; 16 px each side (P `.mfoot .btn`)', () => {
    expect(css).toContain('.nds-modal-f > .nds-floor-btn.fw-fd-close {\n  padding-inline: var(--nds-space-16);\n}')
    expect(css).toContain('@media (max-width: 719px) {\n  .nds-backdrop.sheet > .nds-modal > .nds-modal-f > .nds-floor-btn.fw-fd-close {\n    flex: 1 1 auto;\n    inline-size: 100%;\n  }\n}')
  })

  it('(3e) the tables: 0.94 of the floor\'s 18 px body (≈17 px) at a 1.45 line, 5 × 8 px a cell — a row ≈35 px high, the value bold', () => {
    expect(css).toContain('.fw-fd-table {\n  inline-size: 100%;\n  border-collapse: collapse;\n  font-size: calc(var(--nds-density-font-body) * 0.94);\n  line-height: 1.45;\n}')
    expect(css).toContain('.fw-fd-table td {\n  padding: 5px 8px;')
    expect(css).toMatch(/\.fw-fd-table td:last-child \{[^}]*font-weight: 700;/)
  })
})

describe('step 6 — the Photo window says its title ONCE (F4 (3))', () => {
  it('the window\'s head says "Photo · B-…"; the camera under it draws no second heading (heading={false})', () => {
    const window = src('./basket/help/view/MediaWindow.tsx')
    expect(window).toContain('title={open?.title}')
    expect(window).toMatch(/<CaptureStep\s+kind=\{open\.kind\}\s+title=\{open\.title\}\s+heading=\{false\}/)
  })

  it('a screen\'s camera or recorder keeps its heading (the default); the camera\'s label still names it for a screen reader', () => {
    const parts = src('./tasks/machine/view/MediaParts.tsx')
    expect(parts).toContain('onCancel, heading = true }')
    expect(parts.match(/\{heading \? <h2 className="fw-floor-section-title">\{title\}<\/h2> : null\}/g)).toHaveLength(2)
    expect(parts).toContain('<PhotoCapture label={title}')
    for (const host of ['./basket/help/view/HelpWindowView.tsx', './leader/view/HandoverWindowView.tsx', './me/view/TellOfficeWindow.tsx', './tasks/incident/view/IncidentView.tsx']) expect(src(host), host).not.toContain('heading={false}')
  })
})
