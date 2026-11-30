import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { ASK_TO_TONE } from './basket/help/model'
import { floorChainSchema } from './chains/api'
import { ChainView } from './chains/view/ChainView'
import { MeView, type MeModel } from './me/view/MeView'

/**
 * owb-fl-lm12 (S5 LM round 4, the last; LF look/S5.md rows G1, 14, 18, 31) — web-only look fixes, as the prototype draws them:
 *   G1   the tiles the prototype draws in a tone's SOLID step (`--t-solid`) take `--fw-dept-solid` (lib/dept-solid), the words stay the
 *        tone's text step: the department window's tiles, Scan's Open, the basket's Ask tile, Do this first (chosen), the Ask window's
 *        whom tiles, the leader's Ask the office.
 *   14   Me's "I can work in": icon + short name chips in their tone, no number disc (the chip beside Worker).
 *   18   "The office is told": a borderless pill; "−" held at 0: dashed on the sunken grey, not faded.
 *   31   the floor chain's head always has its order's life chip (the office's StateChip; made on the chain: the route icon in the step's
 *        solid disc); a full lot's held +12 is dashed grey, not faded.
 * Made-up data only.
 */

const css = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** One rule's body, by its exact selector line. */
const rule = (sheet: string, selector: string): string => {
  const at = sheet.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return sheet.slice(at, sheet.indexOf('}', at))
}
const SOLID = 'var(--fw-dept-solid, var(--fw-dept-fg'

describe('G1: the tone tiles draw the solid step, the words stay the text step', () => {
  it('the department window: the tile\'s line, the chosen ring and the ✓ disc (a white tick)', () => {
    const sheet = css('./basket/home/view/home.css')
    const tile = rule(sheet, '.nds-floor-btn.fw-dpick-tile')
    expect(tile).toContain(`border: 2px solid ${SOLID}));`)
    expect(tile).toContain('color: var(--fw-dept-fg);')
    expect(rule(sheet, ".nds-floor-btn.fw-dpick-tile[aria-pressed='true']")).toContain(`box-shadow: inset 0 0 0 2px ${SOLID}));`)
    const tick = rule(sheet, '.fw-dpick-on')
    expect(tick).toContain(`background: ${SOLID}));`)
    expect(tick).toContain('color: var(--fw-dept-on, var(--nds-surface));')
  })

  it('Scan\'s Open: its line in the solid step (the primary colour with no department)', () => {
    expect(rule(css('./scan/view/basket-scan.css'), '.fw-bscan-type > .fw-bscan-open')).toContain(`border: 2px solid ${SOLID}, var(--nds-primary)));`)
  })

  it('the basket\'s Ask tile carries purple\'s tone class and draws its solid line', () => {
    expect(src('./basket/help/HelpTiles.tsx')).toContain("className={`fw-h2-tile ${departmentToneClass('purple')}`} data-tone=\"ask\"")
    const ask = rule(css('./basket/help/help2.css'), ".fw-h2-tile[data-tone='ask'].nds-floor-btn")
    expect(ask).toContain(`border-color: ${SOLID}));`)
    expect(ask).toContain('color: var(--fw-dept-fg);')
    expect(ask).not.toContain('--nds-grid-tone-purple-fg')
  })

  it('Do this first, chosen: violet\'s tone class, its solid line and ring', () => {
    expect(src('./basket/leader/LeaderRow.tsx')).toContain("className={flags.first ? `fw-bk-tile ${departmentToneClass('violet')}` : 'fw-bk-tile'}")
    const first = rule(css('./basket/basket.css'), ".fw-bk-tile[data-tone='first'].nds-floor-btn")
    expect(first).toContain(`border-color: ${SOLID}));`)
    expect(first).toContain(`box-shadow: inset 0 0 0 2px ${SOLID}));`)
    expect(first).not.toContain('--nds-grid-tone-violet-fg')
  })

  it('the Ask window\'s whom tiles: the designer violet, the team leader purple; the line chosen or not, the ring and the ✓ solid', () => {
    expect(ASK_TO_TONE).toEqual({ DESIGNER: 'violet', TEAM_LEADER: 'purple' })
    expect(src('./basket/help/view/HelpWindowView.tsx')).toContain('className={`fw-h2-wtile fw-h2-whom ${departmentToneClass(ASK_TO_TONE[to])}`}')
    const sheet = css('./basket/help/help2.css')
    expect(rule(sheet, '.fw-h2-whom.nds-floor-btn')).toContain(`border-color: ${SOLID}));`)
    expect(rule(sheet, ".fw-h2-whom[aria-pressed='true'].nds-floor-btn")).toContain(`box-shadow: inset 0 0 0 2px ${SOLID}));`)
    const tick = rule(sheet, ".fw-h2-whom[aria-pressed='true']::after")
    expect(tick).toContain(`background: ${SOLID}));`)
    expect(tick).toContain('color: var(--fw-dept-on, var(--nds-surface));')
    expect(sheet).not.toMatch(/\.fw-h2-whom[^{]*\{[^}]*--nds-grid-tone-(violet|purple)-(fg|rule)/)
  })

  it('the leader\'s Ask the office: its line in purple\'s solid step, not the light rule', () => {
    const ask = rule(css('./leader/leader.css'), '.nds-floor-btn.fw-ld-ask')
    expect(ask).toContain(`border: 2px solid ${SOLID}));`)
    expect(ask).not.toContain('--fw-dept-rule')
  })
})

describe('row 14: Me\'s "I can work in" = icon + short name chips, no number disc', () => {
  const cutting = { id: 'd2', no: 2, name: 'Cutting', shortName: 'Cutting', tone: 'orange', icon: 'scissors' } as const
  const stitching = { id: 'd4', no: 4, name: 'Stitching and sewing', shortName: 'Stitching', tone: 'cyan', icon: 'shirt' } as const
  const model: MeModel = {
    name: 'Omar Operator',
    role: 'WORKER',
    profile: { team: { id: 't-1', name: 'Team Tilde' }, leader: { name: 'Tilde Team-leader', self: false }, departments: [], floorLocales: ['en'] },
    state: 'ready',
    departments: [cutting, stitching],
    department: { id: 'd3', no: 3, name: 'Patch & print', shortName: 'Patch & print', tone: 'pink', icon: 'layers' },
    languageName: 'English',
    settings: { large: false, sound: true },
    record: [],
    jobs: [],
  }
  const draw = () => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2']) }, createElement(MeView, { model, onAction: () => undefined })))

  it('each department as the chip beside Worker: its tone, its icon, its short name; the long name the hint; no disc, no number', () => {
    const html = draw()
    const can = html.slice(html.indexOf('fw-me-depts'))
    expect(can).toMatch(/<span class="fw-me-chip fw-dept-tone-orange" data-dept="true"><svg[^>]*lucide-scissors[^>]*>.*?<\/svg>Cutting<\/span>/)
    expect(can).toMatch(/<span class="fw-me-chip fw-dept-tone-cyan" data-dept="true" title="Stitching and sewing"><svg[^>]*lucide-shirt/)
    expect(html).not.toContain('fw-dept-dot')
    expect(html).not.toContain('fw-dept-chip')
    // the head's chip is the same part
    expect(html.slice(0, html.indexOf('fw-me-depts'))).toMatch(/<span class="fw-me-chip fw-dept-tone-pink" data-dept="true"><svg[^>]*lucide-layers/)
  })
})

describe('row 18: the team card — "The office is told" a borderless pill, a held "−" dashed grey', () => {
  const sheet = css('./leader/leader.css')

  it('"The office is told": no line, a pill, 15 px bold words, the 18 px hourglass, 56 px high', () => {
    const told = rule(sheet, '.fw-ld-told')
    expect(told).not.toContain('border:')
    expect(told).toContain('border-radius: var(--nds-radius-pill);')
    expect(told).toContain('font-size: 15px;')
    expect(told).toContain('min-height: 3.5rem;')
    expect(rule(sheet, '.fw-ld-told svg')).toContain('width: 18px;')
  })

  it('"−" held at 0: not faded — dashed line, sunken grey, grey icon', () => {
    const held = rule(sheet, ".nds-floor-btn.fw-ld-sq[aria-disabled='true']")
    for (const part of ['opacity: 1;', 'border-style: dashed;', 'border-color: var(--nds-border-strong);', 'background: var(--nds-surface-sunken);', 'color: var(--nds-text-2);']) expect(held, part).toContain(part)
    expect(rule(sheet, ".nds-floor-btn.fw-ld-sq[aria-disabled='true'] .nds-floor-icon")).toContain('color: var(--nds-text-2);')
  })
})

describe('row 31: the floor chain — the life chip always, its disc solid; a held +12 dashed grey', () => {
  const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
  const answer = {
    line: { id: 'line-1', name: 'Line 1 (A1)' },
    customerCodes: ['SEED-C4'],
    order: { salesOrderId: 'order-105', number: 'SEED-SO-0105', customerCode: 'SEED-C4', subject: 'Team wear', life: 'IN_PRODUCTION' as const },
    steps: [
      { operationId: 'op-cut', name: 'Cut the panels', department: dept(2, 'Cutting', 'orange'), waiting: 0, done: 24, slowest: false },
      { operationId: 'op-print', name: 'Print the logo', department: dept(3, 'Patch & print', 'pink'), waiting: 12, done: 12, slowest: true },
    ],
    lots: [
      { workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 12, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 0 }] },
      { workOrderSizeId: 'cell-m', model: 'HOODIE', size: 'M', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 12, waiting: 0 }, { operationId: 'op-print', done: 0, waiting: 12 }] },
    ],
  }
  const view = (raw: unknown, locale: 'en' | 'it' = 'en') =>
    renderToString(
      createElement(
        I18nProvider,
        { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-board']) },
        createElement(ChainView, { model: { lineId: 'line-1', chain: floorChainSchema.parse(raw), step: 'op-print', state: 'ready', online: true, last: null, now: 0, busy: null, problem: null }, onAction: () => undefined }),
      ),
    )
  const head = (html: string) => html.slice(html.indexOf('fw-fc-hero-row'), html.indexOf('fw-fc-hero-facts'))

  it('made on the chain: the step it is at, the route icon inside the chip (the disc), the chip marked for its solid disc', () => {
    const chip = head(view(answer))
    expect(chip).toMatch(/fw-ld-chip fw-dept-tone-pink is-small fw-fc-life"><span aria-hidden="true"><svg[^>]*lucide-route/)
    expect(chip).toContain('Print the logo')
    expect(chip).not.toContain('data-life')
    const sheet = css('./chains/chain-pictures.css')
    const disc = rule(sheet, ".fw-fc-hero-row .fw-fc-life > span[aria-hidden='true']")
    expect(disc).toContain(`background: ${SOLID}));`)
    expect(disc).toContain('color: var(--fw-dept-on, var(--nds-surface));')
    expect(disc).toContain('border-radius: var(--nds-radius-full);')
  })

  // owr-s5-17 (look row W-8 (1)): Confirmed with its work on the chain is made on it (the step's chip, as in production); an order
  // past the chain (Ready to ship) says its life word — the office's same StateChip, in Italian from its catalogue.
  it('past the chain: the order\'s life word, the office\'s same StateChip (Italian from its catalogue); Confirmed on the chain: the step', () => {
    const confirmed = head(view({ ...answer, order: { ...answer.order, life: 'CONFIRMED' as const } }))
    expect(confirmed).toContain('fw-fc-life')
    expect(confirmed).toContain('Print the logo')
    expect(confirmed).not.toContain('data-life')
    const ready = { ...answer, order: { ...answer.order, life: 'READY_TO_SHIP' as const } }
    const chip = head(view(ready))
    expect(chip).toContain('data-life="READY_TO_SHIP"')
    expect(chip).not.toContain('fw-fc-life')
    const it_ = JSON.parse(readFileSync(new URL('../../messages/it/order-life.json', import.meta.url), 'utf8')) as { life: Record<string, string> }
    expect(head(view(ready, 'it'))).toContain(it_.life.READY_TO_SHIP!)
  })

  it('no order named (several orders, an older answer): no chip, as the office page', () => {
    const chip = head(view({ ...answer, order: null }))
    expect(chip).not.toContain('data-life')
    expect(chip).not.toContain('fw-fc-life')
  })

  it('a full lot\'s +12 is held; a held +12 or −12 draws the dashed grey look, not faded, not in the step\'s tone', () => {
    const html = view(answer)
    const full = html.slice(html.indexOf('fw-fc-lot '), html.indexOf('fw-fc-lot ', html.indexOf('fw-fc-lot ') + 1))
    expect(full).toMatch(/fw-fc-plus[^"]*"[^>]*aria-disabled="true"/)
    const sheet = css('./board/board.css')
    const held = rule(sheet, ".fw-fc-acts > .nds-floor-btn[aria-disabled='true']")
    for (const part of ['opacity: 1;', 'border-style: dashed;', 'border-color: var(--nds-border-strong);', 'background: var(--nds-surface-sunken);', 'color: var(--nds-text-2);']) expect(held, part).toContain(part)
    expect(rule(sheet, ".fw-fc-acts > .nds-floor-btn[aria-disabled='true'] .nds-floor-icon")).toContain('color: var(--nds-text-2);')
  })
})

/**
 * owb-fl-lm12b (lm12's open points 1, 2, 4): the icon on every coloured tile draws the solid step in light and the text step in dark
 * (ONE variable in lib/dept-solid, `--fw-dept-icon`); the chain head's life chip is ONE size in every state (P `.chip`: 12 px, 24 px
 * high); "✓ Seen" on a For you card, the route editor's "Add a step" tiles and its chosen "why" chip take the solid step.
 */
describe('lm12b point 1: a coloured tile\'s icon — solid in light, the text step in dark', () => {
  const ICON = 'color: var(--fw-dept-icon, var(--fw-dept-fg'

  it('ONE variable on every tone class: the solid step in light, the tone\'s text step in dark; no raw colour', () => {
    const table = css('../lib/dept-solid/dept-solid.css')
    expect(table).toContain("[class*='fw-dept-tone-'] {\n  --fw-dept-on: var(--nds-white);\n  --fw-dept-icon: var(--fw-dept-solid);\n}")
    expect(table).toContain(":root.dark [class*='fw-dept-tone-'] {\n  --fw-dept-solid: var(--fw-dept-rule);\n  --fw-dept-icon: var(--fw-dept-fg);\n}")
    expect(table).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d|hsla?\(/i)
  })

  it('every coloured tile\'s icon reads it (the text step where no tone is set)', () => {
    const icons: ReadonlyArray<readonly [string, string]> = [
      ['./basket/home/view/home.css', '.fw-dpick-icon'],
      ['./basket/home/view/home.css', '.fw-fy-seen .nds-floor-icon'],
      ['./basket/help/help2.css', ".fw-h2-tile[data-tone='ask'] .nds-floor-icon"],
      ['./basket/help/help2.css', '.fw-h2-whom .nds-floor-icon'],
      ['./basket/basket.css', ".fw-bk-tile[data-tone='first'] .nds-floor-icon"],
      ['./basket/basket.css', '.fw-bk-whychip[data-on] .nds-floor-icon'],
      ['./basket/basket.css', '.fw-bk-dtile .nds-floor-icon'],
      ['./leader/leader.css', '.fw-ld-ask .nds-floor-icon'],
      ['./leader/leader.css', '.fw-ld-need-tile .nds-floor-icon'],
    ]
    for (const [file, selector] of icons) expect(rule(css(file), selector), selector).toContain(`${ICON}));`)
    expect(rule(css('./scan/view/basket-scan.css'), '.fw-bscan-open .nds-floor-icon')).toContain(`${ICON}, var(--nds-primary)));`)
  })
})

describe('lm12b point 4: "✓ Seen", the "Add a step" tiles and the chosen "why" chip on the solid step', () => {
  it('"✓ Seen": its line solid; the For you card\'s own line stays the tone\'s rule (P `.fnews`)', () => {
    const sheet = css('./basket/home/view/home.css')
    expect(rule(sheet, '.nds-floor-btn.fw-fy-seen')).toContain(`border: 2px solid ${SOLID}));`)
    expect(rule(sheet, '.fw-fy')).toContain('border: 1.5px solid var(--fw-dept-rule);')
  })

  it('an "Add a step" tile: its department\'s solid line, the words its text step', () => {
    const tile = rule(css('./basket/basket.css'), '.fw-bk-dtile.nds-floor-btn')
    expect(tile).toContain(`border-color: ${SOLID}));`)
    expect(tile).toContain('color: var(--fw-dept-fg);')
  })

  it('the chosen "why" chip carries orange\'s tone class; its line and ring solid, no raw tone token left', () => {
    expect(src('./basket/route/view/RouteEditorView.tsx')).toContain("className={model.draft.why === why ? `fw-bk-inl fw-bk-whychip ${departmentToneClass('orange')}` : 'fw-bk-inl fw-bk-whychip'}")
    const chip = rule(css('./basket/basket.css'), ".fw-bk-whychip[data-on].nds-floor-btn")
    expect(chip).toContain(`border-color: ${SOLID}));`)
    expect(chip).toContain(`box-shadow: inset 0 0 0 2px ${SOLID}));`)
    expect(chip).not.toContain('--nds-grid-tone-orange')
  })
})

// owb-fl-lm14 (look row 31, P v2.css `.fl .chip`): the floor's chip is 13 px (the office's 12): the size moved, the one size stays.
describe('lm12b point 2: the chain head\'s life chip — one size in every state (P `.fl .chip`: 13 px, 24 px high)', () => {
  const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
  const answer = (life: 'IN_PRODUCTION' | 'READY_TO_SHIP') => ({
    line: { id: 'line-1', name: 'Line 1 (A1)' },
    order: { salesOrderId: 'order-105', number: 'SEED-SO-0105', customerCode: 'SEED-C4', subject: 'Team wear', life },
    steps: [{ operationId: 'op-print', name: 'Print the logo', department: dept(3, 'Patch & print', 'pink'), waiting: 12, done: 0, slowest: false }],
    lots: [{ workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-print', done: 0, waiting: 12 }] }],
  })
  const head = (life: 'IN_PRODUCTION' | 'READY_TO_SHIP') => {
    const html = renderToString(
      createElement(
        I18nProvider,
        { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) },
        createElement(ChainView, { model: { lineId: 'line-1', chain: floorChainSchema.parse(answer(life)), step: 'op-print', state: 'ready', online: true, last: null, now: 0, busy: null, problem: null }, onAction: () => undefined }),
      ),
    )
    return html.slice(html.indexOf('fw-fc-hero-row'), html.indexOf('fw-fc-hero-facts'))
  }

  it('made on the chain: 13 px semibold, 24 px high, the 18 px disc with the 11 px route icon', () => {
    expect(head('IN_PRODUCTION')).toContain('fw-fc-life')
    const sheet = css('./chains/chain-pictures.css')
    const chip = rule(sheet, '.fw-fc-hero-row > .fw-ld-chip.fw-fc-life')
    for (const part of ['min-height: 24px;', 'font-size: var(--nds-font-size-base);', 'font-weight: var(--nds-font-weight-semibold);', 'gap: var(--nds-space-6);']) expect(chip, part).toContain(part)
    const disc = rule(sheet, ".fw-fc-hero-row .fw-fc-life > span[aria-hidden='true']")
    expect(disc).toContain('width: 18px;')
    expect(disc).toContain('height: 18px;')
    expect(rule(sheet, '.fw-fc-hero-row .fw-fc-life svg')).toContain('width: 11px;')
  })

  // owr-s5-17 (look row W-8 (1)): a Confirmed order on the chain is made on it now; past the chain (Ready to ship) the StateChip.
  it('not made on the chain: the office\'s StateChip, set to the same 13 px and 24 px in the floor head', () => {
    expect(head('READY_TO_SHIP')).toMatch(/class="nds-pill [^"]*fw-sheet-st[^"]*"[^>]*data-life="READY_TO_SHIP"/)
    const pill = rule(css('./chains/chain-pictures.css'), '.fw-fc-hero-row > .nds-pill.fw-sheet-st')
    expect(pill).toContain('min-height: 24px;')
    expect(pill).toContain('font-size: var(--nds-font-size-base);')
  })
})
