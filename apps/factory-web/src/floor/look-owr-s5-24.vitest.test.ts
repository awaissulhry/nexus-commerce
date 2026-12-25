import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { STAY_CODES, STAY_WORDS } from '@nexus/factory-domain/production/baskets/moves'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { catalogueFor, CATALOGUE, createTranslator, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { dayOf } from '../lib/record-thread/parts/time'
import { senderTone } from '../lib/record-thread/parts/tones'
import { dockDraws } from './basket/dock/BasketDock'
import { basketRead } from './basket/fixtures'
import { dockOf, qualityOf, viewOf } from './basket/model'
import { FLOOR_REFUSALS, PHONE_REFUSALS, problemWordsOf, refusalWordsOf, stayCodeOf, stayWordsOf } from './basket/refusal'
import { STEPS_READY } from './basket/steps'
import { message, NOW } from './chat/fixtures'
import { FLOOR_TONES, floorToneOf, quoteLinkOf, rowModelOf, senderKeyOf, type ChatWords } from './chat/model'
import { myRecordOf } from './me/record'
import { sentEntryOf } from './me/sent-log'
import { MeView, type MeModel } from './me/view/MeView'
import { onlineFirst } from './queue/online-first'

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

describe('steps 10 + 10b — the floor chat re-points no chip of the design system (BASE\'s pin)', () => {
  const css = src('./chat/chat.css')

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
    expect(view).toContain('<FloorButton size="sm" variant="secondary" className="fw-bdesign-close" onClick={() => onAction({ type: \'close\' })}>\n      {tb(\'steps.close\')}\n    </FloorButton>')
    expect(view).toContain('footer={close}>')
    expect(view).not.toMatch(/icon=\{<X \/>\}/)
    expect(view).not.toContain('FloorActionBar')
  })

  it('(3d) at the end on a tablet or a PC (the DS foot), the whole width on a phone; 16 px each side (P `.mfoot .btn`)', () => {
    expect(css).toContain('.nds-modal-f > .nds-floor-btn.fw-bdesign-close {\n  padding-inline: var(--nds-space-16);\n}')
    expect(css).toContain('@media (max-width: 719px) {\n  .nds-backdrop.sheet > .nds-modal > .nds-modal-f > .nds-floor-btn.fw-bdesign-close {\n    flex: 1 1 auto;\n    inline-size: 100%;\n  }\n}')
  })

  it('(3e) the tables: 0.94 of the floor\'s 18 px body (≈17 px) at a 1.45 line, 5 × 8 px a cell — a row ≈35 px high, the value bold', () => {
    expect(css).toContain('.fw-bdesign-table {\n  inline-size: 100%;\n  border-collapse: collapse;\n  font-size: calc(var(--nds-density-font-body) * 0.94);\n  line-height: 1.45;\n}')
    expect(css).toContain('.fw-bdesign-table td {\n  padding: 5px 8px;')
    expect(css).toMatch(/\.fw-bdesign-table td:last-child \{[^}]*font-weight: 700;/)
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

describe('step 7 — My record: a sent Problem names its basket and its kind, as the prototype (F6 (2); P/core.js:588, P/floor.js:88)', () => {
  const CODE = 'BN-EX-0001J2-2'
  const at = new Date(Date.parse('2026-11-30T10:00:00.000Z'))
  const payload = { typeId: 't-damaged', bundleId: 'b-1', workOrderId: 'wo-1' }
  const model = (record: MeModel['record']): MeModel => ({ name: 'Omar Example', role: 'WORKER', profile: null, state: 'ready', departments: [], department: null, languageName: 'English', settings: { large: false, sound: true }, record, locale: 'en', jobs: [] })
  const draw = (m: MeModel) => renderToString(createElement(FloorWordsProvider, { locale: 'en' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2']) }, createElement(MeView, { model: m, onAction: () => undefined }))))

  it('the device keeps what the help window knew: the basket\'s code and the call type\'s code (never sent); none: as before', () => {
    expect(sentEntryOf('andon.call.send', payload, 'e-1', 'w-1', at, { code: CODE, typeCode: 'DAMAGED' })).toEqual({ id: 'e-1', kind: 'andon.call.send', code: CODE, step: null, typeCode: 'DAMAGED', occurredAt: at.toISOString(), workerId: 'w-1' })
    expect(sentEntryOf('andon.call.send', payload, 'e-1', 'w-1', at)).toEqual({ id: 'e-1', kind: 'andon.call.send', code: null, step: null, occurredAt: at.toISOString(), workerId: 'w-1' })
    // the payload's own code wins (a scan names its basket itself)
    expect(sentEntryOf('production.scan.report', { code: 'BN-EX-0002-1' }, 'e-2', 'w-1', at, { code: CODE }).code).toBe('BN-EX-0002-1')
  })

  it('the row: "Problem", the basket, its kind (not "Told"); an ask or an unknown code keeps "Told"; a queued problem names none', () => {
    const sent = [sentEntryOf('andon.call.send', payload, 'e-1', 'w-1', at, { code: CODE, typeCode: 'DAMAGED' })]
    expect(myRecordOf([], 'w-1', sent)[0]).toMatchObject({ what: 'problem', code: CODE, to: 'told', problemKind: 'DAMAGED' })
    expect(myRecordOf([], 'w-1', [sentEntryOf('andon.call.send', payload, 'e-2', 'w-1', at, { code: CODE, typeCode: 'ASK_LOGO' })])[0]!.problemKind).toBeNull()
    expect(myRecordOf([], 'w-1', [sentEntryOf('andon.call.send', payload, 'e-3', 'w-1', at, { code: CODE, typeCode: 'SITE_OWN' })])[0]!.problemKind).toBeNull()
    const queued = { clientEventId: 'q-1', kind: 'andon.call.send' as const, payload, occurredAt: at.toISOString(), workerId: 'w-1', state: 'waiting' as const, refusal: null }
    expect(myRecordOf([queued], 'w-1')[0]).toMatchObject({ what: 'problem', code: null, to: 'told', problemKind: null })
  })

  it('Me draws it: the basket\'s picture part (no history mark), "Problem" and "B-0001J2", "Damaged piece" — never "Told", never the card code', () => {
    const html = draw(model(myRecordOf([], 'w-1', [sentEntryOf('andon.call.send', payload, 'e-1', 'w-1', at, { code: CODE, typeCode: 'DAMAGED' })])))
    const record = html.slice(html.indexOf('id="fw-me-record"'))
    expect(record).toContain('class="fw-me-logpic"')
    expect(record).not.toContain('class="fw-me-logic"')
    expect(record).toContain('Problem')
    expect(record).toContain('<bdi class="fw-me-logcode">B-0001J2</bdi>')
    expect(record).toContain('Damaged piece')
    expect(record).not.toContain('Told')
    expect(record).not.toContain(CODE)
  })

  it('the note rides the online-first path to remember (only what went at once); the help window gives the basket and the tile\'s code', async () => {
    const kept: unknown[] = []
    const queue = { enqueue: async () => { throw new Error('not queued') }, remember: (...args: unknown[]) => void kept.push(args) }
    const note = { code: CODE, typeCode: 'DAMAGED' }
    await onlineFirst(queue as never, { online: true, kind: 'andon.call.send', payload, attempt: async () => ({ ok: true as const }), note })
    expect(kept).toHaveLength(1)
    expect((kept[0] as unknown[])[3]).toEqual(note)
    // owr-s5-f2 (pin moved; FLOOR finish audit row 4): an ask's note also keeps to whom it went, for My record's "Ask to the designer"
    expect(src('./basket/help/HelpWindow.tsx')).toContain("raisePayload(typeId, read, group === 'ASK' ? whom : undefined), { code: read.basket.code, typeCode: code, ...(group === 'ASK' ? { askTo: whom } : {}) })")
    expect(src('./basket/help/api.ts')).toContain('...(note ? { note } : {}),')
    // never sent: the payload the office gets is the same
    expect(src('./basket/help/api.ts')).toContain("body: { ...payload, clientEventId }")
  })
})

describe('step 8 — the role chip\'s icon is lucide `user` for the team leader too (F7 (2); P/floor.js:97 `ic(\'user\')` for both roles)', () => {
  const me = (role: MeModel['role']): MeModel => ({ name: 'Tilde Example', role, profile: null, state: 'ready', departments: [], department: null, languageName: 'English', settings: { large: false, sound: true }, record: [], locale: 'en', jobs: [] })
  const roleChip = (role: MeModel['role']) => {
    const html = renderToString(createElement(FloorWordsProvider, { locale: 'en' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2']) }, createElement(MeView, { model: me(role), onAction: () => undefined }))))
    const at = html.indexOf('class="fw-me-chips"')
    return html.slice(at, html.indexOf('</span>', at))
  }

  it('the team leader\'s chip: the person mark (`lucide-user`), no tick on it; the worker\'s the same mark', () => {
    for (const role of ['LEADER', 'WORKER'] as const) {
      const chip = roleChip(role)
      expect(chip, role).toMatch(/lucide-user(?![\w-])/)
      expect(chip, role).not.toContain('lucide-user-check')
      expect(chip, role).not.toContain('lucide-user-round')
    }
  })

  it('"Team leader: <name>" keeps its user-check (P `ic(\'usercheck\')` there)', () => {
    // Pin moved (owr-s5-40 step 2, P/floor.js:98 `FW('leaderIs')` + the name): in Urdu "Team leader" on two lines and the name once; in
    // Italian and English the one line "Team leader: <name>" as before — the user-check before both.
    expect(src('./me/view/MeView.tsx')).toMatch(/<UserCheck aria-hidden \/>\s*\{\/\*[^*]*\*\/\}\s*\{urdu \? \(\s*<>\s*\{fw\('me\.leaderRole'\)\}\s*<bdi>\{leaderName\}<\/bdi>\s*<\/>\s*\) : \(\s*t\('me\.leaderIs', \{ name: leaderName \}\)\s*\)\}/)
  })
})

describe('step 9 (b) — EVERY refusal of the floor\'s basket screens in the floor\'s own words, en · it · ur (W-93: ALREADY_REPORTED)', () => {
  const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
  const tbIt = createTranslator('it', messagesFor('it', ['floor-basket'])['floor-basket']!)
  const RAW = 'You reported bundle BN-EX-0001J2-2 already at Op 10 at 21:16.'

  it('W-93: the Start refused after "Moved by mistake" says the floor\'s words and the way on (Change → Steps) — no card code, no Op, no code', () => {
    const words = problemWordsOf({ kind: 'refused', code: 'ALREADY_REPORTED', message: RAW, fix: 'Discard this one.' }, tb)
    expect(words).toBe('This step is done already. Tap Change to move the basket on, or ask your team leader.')
    for (const bad of ['BN-', 'Op 10', 'ALREADY_REPORTED', 'bundle', '21:16']) expect(words).not.toContain(bad)
    expect(problemWordsOf({ kind: 'refused', code: 'ALREADY_REPORTED', message: RAW, fix: null }, tbIt)).toBe('Questa fase è già fatta. Tocca Cambia per mandare avanti il cesto, o chiedi al capo squadra.')
  })

  it('a code the floor does not know: one sentence, never the office\'s words; no network, not allowed, anything else: the floor\'s own', () => {
    expect(problemWordsOf({ kind: 'refused', code: 'SOMETHING_NEW', message: 'Raw office English BN-EX-1-1.', fix: null }, tb)).toBe('This cannot be done now. Ask your team leader.')
    expect(refusalWordsOf('SOMETHING_NEW', tb)).toBe('This cannot be done now. Ask your team leader.')
    expect(problemWordsOf({ kind: 'offline' }, tb)).toBe(tb('dock.needsNetwork'))
    expect(problemWordsOf({ kind: 'forbidden', path: null, message: 'This order is need to know.' }, tb)).toBe('This is not open to you. Ask your team leader.')
    expect(problemWordsOf({ kind: 'conflict', message: 'Changed meanwhile.' }, tb)).toBe(tb('dock.failed'))
  })

  it('the phone\'s own refusals keep their words (already the floor\'s): the Steps plan, a basket that stays, a quality photo', () => {
    // owr-s5-41 moved this pin: + TAKE_OVER (a team leader's take over the server refused, in the floor's words for a leader).
    expect(PHONE_REFUSALS).toEqual(['leaderBack', 'packFirst', 'STAY', 'PHOTO', 'TAKE_OVER'])
    for (const code of PHONE_REFUSALS) expect(problemWordsOf({ kind: 'refused', code, message: 'Floor words.', fix: null }, tb)).toBe('Floor words.')
    // a server code is never kept as it came
    for (const code of FLOOR_REFUSALS) expect(problemWordsOf({ kind: 'refused', code, message: RAW, fix: null }, tb), code).not.toBe(RAW)
  })

  it('a basket that stays: its stay code read back from the answer\'s words (STAY_WORDS), said in the floor\'s words; unknown: the one sentence', () => {
    for (const code of STAY_CODES) {
      const said = STAY_WORDS[code].replace('{code}', 'BN-EX-0001J2-2')
      expect(stayCodeOf(said), code).toBe(code)
      expect(stayWordsOf(said, tb), code).toBe(tb(`refused.stay.${code}`))
      expect(stayWordsOf(said, tb), code).not.toContain('BN-')
    }
    expect(stayWordsOf('Something else.', tb)).toBe('This cannot be done now. Ask your team leader.')
    expect(stayWordsOf(undefined, tb)).toBe('This cannot be done now. Ask your team leader.')
  })

  it('every word in English, Italian (basket = "cesto") and Urdu; none says a code, a card code or an Op number', () => {
    const keys = [...FLOOR_REFUSALS.map((code) => `refused.${code}`), ...STAY_CODES.map((code) => `refused.stay.${code}`), 'refused.other', 'refused.forbidden']
    for (const key of keys) {
      const en = CATALOGUE.en['floor-basket']![key]
      const it = CATALOGUE.it['floor-basket']![key]
      const ur = URDU['floor-basket']![key]
      for (const [locale, words] of [['en', en], ['it', it], ['ur', ur]] as const) {
        expect(words, `${locale} ${key}`).toBeTruthy()
        expect(words, `${locale} ${key}`).not.toMatch(/BN-|Op \d|[A-Z]{3,}_[A-Z]/)
      }
      expect(it, key).not.toMatch(/\bbasket\b|\bbundle\b/i)
    }
    expect(CATALOGUE.it['floor-basket']!['refused.ON_HOLD']).toContain('cesto')
  })

  it('a sweep: no basket, leader, chain, Me or chat screen shows a refusal\'s raw message any more; each says it through basket/refusal.ts', () => {
    const FLOOR = fileURLToPath(new URL('./', import.meta.url))
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return files(path)
      return /\.tsx?$/.test(name) && !name.includes('.test.') && !name.endsWith('fixtures.ts') ? [path] : []
    })
    const raw = /problem\.message\s*(?:\|\||\?\?|:)|found\.message\s*(?:\|\||\)|:)|refusal\??\.message|refusal\.message\b|stayWords\[0\] \?\?/
    const found = ['basket', 'leader', 'chains', 'me', 'chat']
      .flatMap((folder) => files(join(FLOOR, folder)))
      // leader/day/model.ts only finds the baskets' codes in a refusal; it shows no word of it.
      .filter((file) => !file.endsWith('refusal.ts') && !file.endsWith(join('leader', 'day', 'model.ts')) && raw.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(FLOOR.length))
    expect(found).toEqual([])
    for (const [file, call] of [
      ['./basket/page/BasketPage.tsx', 'const said = (found: TaskProblem): string => problemWordsOf(found, tb)'],
      // owr-a-gh-floor-words-2 (pin moved, the Urdu walk W6): the basket page keeps HOW to say its refusal and says it when drawn.
      ['./basket/page/BasketPage.tsx', "say: (t) => refusalWordsOf(refusal.code, t)"],
      ['./basket/steps/StepsWindow.tsx', 'const said$ = (found: TaskProblem): string => problemWordsOf(found, tb)'],
      ['./leader/GiveWindow.tsx', 'setSaid(problemWordsOf(failed, tb))'],
      // S5 N25: the person window (give, take back, Start for, Done for)
      ['./leader/person/PersonWindow.tsx', 'setSaid(problemWordsOf(problem, tb))'],
      ['./basket/leader/LeaderRow.tsx', 'const failed = (problem: TaskProblem) => problemWordsOf(problem, tb)'],
      ['./leader/LeaderHome.tsx', 'const wordsOf = (problem: TaskProblem): string => problemWordsOf(problem, tb)'],
      ['./basket/help/view/HelpWindowView.tsx', "problem.code === 'NO_STATION' ? t('window.noStation') : problemWordsOf(problem, tb)"],
      ['./me/view/MeView.tsx', '<bdi>{refusalWordsOf(row.refusal, tb)}</bdi>'],
      ['./chains/Chain.tsx', 'problemWordsOf(answer.problem, tb)'],
      ['./chat/FloorChat.tsx', 'refusalWordsOf(found.code, tb)'],
    ] as const) expect(src(file), file).toContain(call)
  })
})

describe('step 9 (a) — no dead Start after "Moved by mistake": the dock follows the server\'s `can.start` (W-93; the lead\'s pick A)', () => {
  // The server's read says can.start false at a step whose report the START still counts (baskets/read.ts over factory-domain
  // standingForStart, the START's own rule): "Moved by mistake" back to a step already reported. Made-up data.
  const dockFor = (start: boolean, extra: Parameters<typeof basketRead>[0] = {}) => {
    const read = basketRead({ place: { operationId: 'op-2', how: 'MOVE', waitingFirst: false }, work: { state: 'WAITING', mine: false }, ...extra })
    const view = viewOf({ ...read, can: { ...read.can!, start } })!
    return dockOf({ view, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: qualityOf(view.quality, view.quality?.steps ?? []) })
  }

  it('a waiting basket the server will not start (moved back by mistake to a reported step): no Start; its Done sends it on, as the server takes it', () => {
    const dock = dockFor(false)
    expect(dock).toMatchObject({ kind: 'working', main: 'done', pause: false, again: true })
    expect(dockDraws({ dock, canAsk: true, problem: null })).toBe(true)
    // a team leader on it: the same (the server refuses the START to everyone; the Steps window stays the way on)
    const view = viewOf({ ...basketRead({ place: { operationId: 'op-2', how: 'MOVE', waitingFirst: false } }), can: { ...basketRead().can!, start: false } })!
    expect(dockOf({ view, scanned: true, leader: true, designPending: false, stepsReady: STEPS_READY, quality: null })).toEqual(dock)
    // Neither right: nothing to press, as before.
    const none = viewOf({ ...basketRead({ place: { operationId: 'op-2', how: 'MOVE', waitingFirst: false } }), can: { ...basketRead().can!, start: false, done: false } })!
    expect(dockOf({ view: none, scanned: true, leader: true, designPending: false, stepsReady: STEPS_READY, quality: null })).toEqual({ kind: 'none' })
  })

  it('"Work again" (the server says can.start true) and a fresh waiting step keep Start; a changed design still asks first', () => {
    expect(dockFor(true)).toEqual({ kind: 'start' })
    expect(dockFor(true, { place: { operationId: 'op-4', how: 'SCANS', waitingFirst: false } })).toEqual({ kind: 'start' })
  })

  it('the dock reads the server\'s word in its one place (model dockOf); the web makes no rule of its own', () => {
    const model = src('./basket/model.ts')
    expect(model).toContain("return view.can.start ? { kind: 'start' } : doneBeforeDockOf(view)")
    const read = src('../../../factory-api/src/modules/production/baskets/read.ts')
    expect(read).toContain('const startStanding = facts.place.operationId !== null ? standingForStart(facts.operations, facts.flow.standing, bundleId, facts.moves) : null')
    expect(read).toContain('&& !reportedForStart,')
  })
})
