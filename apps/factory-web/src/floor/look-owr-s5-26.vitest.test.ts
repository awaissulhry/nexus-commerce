import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { Eye, ShieldCheck } from 'lucide-react'
import { movedNoteOf } from './basket/api'
import { qcPointIcon } from './basket/dock/QcCard'
import { basketHome, route } from './basket/fixtures'
import { sentBasketsOfGroup } from './basket/steps/model'
import { keepHome, offlineHomeOf } from './basket/home/kept'
import { atFeedEnd, keptAtEnd, type FeedHold } from './chat/view/Conversation'
import { keptDeptOf, myRecordOf, recordDeptOf, sentAtOf, sentBasketsOf, sentStepsOf } from './me/record'
import { sentEntryOf } from './me/sent-log'
import { MeView, type MeModel } from './me/view/MeView'
import { onlineFirst } from './queue/online-first'

/**
 * owr-s5-26 — the floor's look round 7 leftovers (look/S5.md rows named per block; look7-A's findings). Written, run at the end (Owner
 * rule "checks only at the end"). Made-up codes only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`). */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}

describe('step 1 — the chat\'s Find box typed in: a white pill with a blue edge, no ring, no glow (S5-3b (3); P v2.css:691 `.cd-q:focus-within`)', () => {
  const css = src('./chat/chat.css')

  it('the focused box: the blue edge on white, and the DS field\'s outline + glow taken off', () => {
    const rule = ruleOf(css, '.fw-fchat .nds-field.fw-fchat-q:focus-within')
    expect(rule).toContain('border-color: var(--nds-primary);')
    expect(rule).toContain('background: var(--nds-surface);')
    expect(rule).toContain('outline: none;')
    expect(rule).toContain('box-shadow: none;')
    // Never a ring of its own (P `.cd-q input{outline:0}`): the input inside draws none either.
    expect(rule).not.toMatch(/outline: \d/)
    expect(ruleOf(css, '.fw-fchat .nds-field.fw-fchat-q > input:focus-visible')).toContain('outline: none;')
  })

  it('the rule is one class above the DS field\'s own focus (it wins whatever the load order)', () => {
    const ds = src('../../../../packages/ui/src/styles/primitives.css')
    // The DS draws its ring on `.nds-field:focus-within` (0,2,0); the chat's rule is (0,4,0).
    expect(ruleOf(ds, '.nds-field:focus-within')).toContain('box-shadow: var(--nds-focus-ring);')
    expect(css).toContain('.fw-fchat .nds-field.fw-fchat-q:focus-within {')
  })

  it('BASE\'s floor ring still leaves the chat\'s own boxes out', () => {
    expect(src('../shell/base.css')).toContain(":root[data-density='floor'] :is(.nds-field:focus-within, .nds-textarea:focus):not(.fw-fchat *) {")
  })
})

describe('step 2 — My record: a sent step move and a sent Done say "Basket B-0001J2" and from → to, as the prototype (F6 (3); P/core.js:577, :584, P/floor.js:88)', () => {
  const CODE = 'BN-EX-0001J2-2'
  const at = new Date(Date.parse('2026-12-01T09:00:00.000Z'))
  const CUT = { no: 2, shortName: 'Cutting' }
  const STITCH = { no: 4, shortName: 'Stitching' }
  const MOVE = { bundleIds: ['b-1'], toOperationId: 'op-4', kind: 'FORWARD' }
  const model = (record: MeModel['record']): MeModel => ({ name: 'Omar Example', role: 'WORKER', profile: null, state: 'ready', departments: [], department: null, languageName: 'English', settings: { large: false, sound: true }, record, locale: 'en', jobs: [] })
  const draw = (m: MeModel) => renderToString(createElement(FloorWordsProvider, { locale: 'en' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2', 'floor-basket']) }, createElement(MeView, { model: m, onAction: () => undefined }))))
  const recordOf = (html: string) => html.slice(html.indexOf('id="fw-me-record"'))
  /** The words in their order in the line (each found after the one before). */
  const inOrder = (line: string, words: readonly string[]) => words.reduce<number[]>((found, word) => [...found, line.indexOf(word, (found[found.length - 1] ?? -1) + 1)], []).every((index) => index >= 0)

  it('the note\'s department: its number and its ONE short name; Ready to ship as READY; none: null', () => {
    expect(recordDeptOf(CUT)).toEqual({ no: 2, name: 'Cutting' })
    expect(recordDeptOf(null, true)).toBe('READY')
    expect(recordDeptOf(STITCH, true)).toBe('READY')
    expect(recordDeptOf(null)).toBeNull()
    expect(recordDeptOf({ no: 3, shortName: '  ' })).toBeNull()
    // what the device keeps is read back by its shape (its storage may hold anything)
    expect(keptDeptOf({ no: 2, name: 'Cutting' })).toEqual({ no: 2, name: 'Cutting' })
    expect(keptDeptOf('READY')).toBe('READY')
    for (const junk of [null, undefined, 'Cutting', 7, { no: '2', name: 'Cutting' }, { no: 2.5, name: 'Cutting' }, { no: 2, name: '' }, { no: 2 }]) expect(keptDeptOf(junk)).toBeNull()
  })

  it('the device keeps the departments only when the screen gave them (an entry with none keeps its old shape)', () => {
    expect(sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) })).toEqual({ id: 'e-1', kind: 'production.baskets.move', code: CODE, step: null, fromDept: { no: 2, name: 'Cutting' }, toDept: { no: 4, name: 'Stitching' }, occurredAt: at.toISOString(), workerId: 'w-1' })
    expect(sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE })).toEqual({ id: 'e-1', kind: 'production.baskets.move', code: CODE, step: null, occurredAt: at.toISOString(), workerId: 'w-1' })
    expect(sentEntryOf('production.scan.report', { code: CODE }, 'e-2', 'w-1', at, { fromDept: recordDeptOf(STITCH), toDept: 'READY' })).toMatchObject({ code: CODE, fromDept: { no: 4, name: 'Stitching' }, toDept: 'READY' })
  })

  it('the row: "Basket" with the code and from → to for a sent move and a sent Done; only those two kinds; a queued one stays as before', () => {
    const moved = myRecordOf([], 'w-1', [sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) })])[0]
    expect(moved).toMatchObject({ what: 'basket', code: CODE, from: null, to: null, fromDept: { no: 2, name: 'Cutting' }, toDept: { no: 4, name: 'Stitching' }, ticks: 'office' })
    const done = myRecordOf([], 'w-1', [sentEntryOf('production.scan.report', { code: CODE, good: 1 }, 'e-2', 'w-1', at, { fromDept: recordDeptOf(STITCH), toDept: 'READY' })])[0]
    expect(done).toMatchObject({ what: 'basket', code: CODE, to: null, fromDept: { no: 4, name: 'Stitching' }, toDept: 'READY' })
    // no departments noted (an older entry): as before — a move "Moved", a Done "Done"
    expect(myRecordOf([], 'w-1', [sentEntryOf('production.baskets.move', MOVE, 'e-3', 'w-1', at, { code: CODE })])[0]).toMatchObject({ what: 'moved', fromDept: null, toDept: null })
    expect(myRecordOf([], 'w-1', [sentEntryOf('production.scan.report', { code: CODE }, 'e-4', 'w-1', at)])[0]).toMatchObject({ what: 'basket', to: 'done', fromDept: null, toDept: null })
    // another kind never takes them; a junk department is no department
    expect(sentStepsOf({ kind: 'production.scan.pause', toDept: { no: 4, name: 'Stitching' } })).toBeNull()
    expect(sentStepsOf({ kind: 'production.baskets.move', toDept: { no: 'x' } })).toBeNull()
    expect(sentStepsOf({ kind: 'production.baskets.move', fromDept: 'junk', toDept: 'READY' })).toEqual({ what: 'basket', from: null, to: null, fromDept: null, toDept: 'READY' })
    // a move kept in the queue: its payload holds ids only — "Moved", no departments (nothing is read from the server)
    const queued = { clientEventId: 'q-1', kind: 'production.baskets.move' as const, payload: MOVE, occurredAt: at.toISOString(), workerId: 'w-1', state: 'waiting' as const, refusal: null }
    expect(myRecordOf([queued], 'w-1')[0]).toMatchObject({ what: 'moved', code: null, fromDept: null, toDept: null, ticks: 'phone' })
  })

  it('Me draws a move: the basket\'s picture part · "Basket" · "B-0001J2" · Cutting → Stitching · "At the office" — never "Moved", never the card code', () => {
    const line = recordOf(draw(model(myRecordOf([], 'w-1', [sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) })]))))
    expect(line).toContain('class="fw-me-logpic"')
    expect(line).not.toContain('class="fw-me-logic"')
    expect(line).toContain('<bdi class="fw-me-logcode">B-0001J2</bdi>')
    expect(line).not.toContain('Moved')
    expect(line).not.toContain(CODE)
    expect(line).toContain('<span class="fw-me-logfrom"><bdi>Cutting</bdi></span>')
    expect(inOrder(line, ['Basket', 'B-0001J2', 'fw-me-logfrom', 'Cutting', 'lucide-arrow-right', 'Stitching', 'At the office'])).toBe(true)
  })

  it('Me draws a Done to the last step: Stitching → "Ready to ship" (floor-basket state.READY), never "Done"', () => {
    const line = recordOf(draw(model(myRecordOf([], 'w-1', [sentEntryOf('production.scan.report', { code: CODE, good: 1 }, 'e-2', 'w-1', at, { fromDept: recordDeptOf(STITCH), toDept: 'READY' })]))))
    expect(inOrder(line, ['Basket', 'B-0001J2', 'Stitching', 'lucide-arrow-right', 'Ready to ship'])).toBe(true)
    expect(line).not.toContain('>Done<')
  })

  it('the note rides the online-first path to remember only (the body the office gets is the same); the three screens give it', async () => {
    const kept: unknown[] = []
    const queue = { enqueue: async () => { throw new Error('not queued') }, remember: (...args: unknown[]) => void kept.push(args) }
    const note = { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) }
    await onlineFirst(queue as never, { online: true, kind: 'production.baskets.move', payload: MOVE, attempt: async () => ({ ok: true as const }), note })
    expect((kept[0] as unknown[])[1]).toEqual(MOVE)
    expect((kept[0] as unknown[])[3]).toEqual(note)
    const api = src('./basket/api.ts')
    // owr-s5-ov-c2a (pin moved; C35): reportDone also takes the page's client id (a refused Done is sent again under it).
    expect(api).toContain('export function reportDone(api: ApiClient, queue: KeepsActions, online: boolean, body: { readonly code: string; readonly workOrderOperationId: string; readonly good: number; readonly scrap?: readonly unknown[]; readonly rework?: readonly unknown[] }, note?: SentNote, clientEventId?: string) {')
    // pin moved (fix round 21 Dec, FR-5 R3 #1): + `after` — the send back follows the basket's ticks kept on the phone.
    expect(api).toContain('export function moveBaskets(api: ApiClient, queue: KeepsActions, online: boolean, body: MoveBody, note?: SentNote, after?: (item: QueueItem) => boolean) {')
    // the Done's note as it is; a move's once the office answered (owr-s5-26 step 12: only when every basket moved)
    expect(api.match(/\.\.\.\(note \? \{ note \} : \{\}\),/g)).toHaveLength(1)
    expect(api).toContain('...(note ? { note: (answer: TaskOutcome<MoveAnswer>) => movedNoteOf(answer, note) } : {}),')
    expect(api).toContain("body: { ...body, clientScanId }")
    expect(api).toContain("body: { ...body, clientEventId }")
    const steps = src('./basket/steps/StepsWindow.tsx')
    expect(steps).toContain('const note = { code: one.basket.code, fromDept: recordDeptOf(from?.dept ?? null), toDept: recordDeptOf(row.dept, row.key === READY_KEY) }')
    expect(steps).toMatch(/moveBaskets\(api, queue, online, \{ bundleIds: \[one\.basket\.id\][^\n]*\}, note\)/)
    const page = src('./basket/page/BasketPage.tsx')
    // owr-s5-ov-c2a (pin moved; C35): the note is made first, the call names the Done's client id (a refused Done is sent again under it).
    expect(page).toContain('const note = { fromDept: recordDeptOf(fromDept), toDept: recordDeptOf(nextDept, nextDept === null) }')
    expect(page).toContain('reportDone(api, queue, online, body, note, clientScanId)')
    // pin moved (fix round 21 Dec, FR-5 R3 #1): the send back's `after` (its basket's ticks) follows the note.
    expect(page).toContain('{ code: view.basket.code, fromDept: recordDeptOf(bar.now?.dept ?? null), toDept: recordDeptOf(to) }, after)')
  })
})

describe('step 3 — Will be late and Handover at the prototype\'s px (W-90 (h5) (h6); P v2.css:336 `.fbtn2`, :1132 `.fbtn2.inl`, :329 `.bigbtn`, :1149 `.fq-n`)', () => {
  const basket = src('./basket/basket.css')
  const hand = src('./leader/handover.css')

  it('Will be late: the day tiles\' words 16 px (the floor\'s label size; the big number keeps its 30), still 76 high', () => {
    const day = ruleOf(basket, '.fw-bk-day.nds-floor-btn')
    expect(day).toContain('font-size: var(--nds-density-font-label);')
    expect(day).toContain('min-height: 4.75rem;')
    expect(ruleOf(basket, '.fw-bk-day-n')).toContain('font-size: 1.875rem;')
    // the rule stands after the shared tile's 15 px (the same weight, so the later one wins)
    expect(basket.indexOf('.fw-bk-day.nds-floor-btn {')).toBeGreaterThan(basket.indexOf('.fw-bk-tile.nds-floor-btn {'))
    expect(src('./basket/leader/LateWindow.tsx')).toContain('className="fw-bk-tile fw-bk-day"')
  })

  it('Will be late: "The customer hears it…" on a 22 px line box (15 px × 1.45), still 12 px more below the reasons', () => {
    const note = ruleOf(basket, '.fw-bk-late > .fw-bk-steps-note')
    expect(note).toContain('line-height: 1.45;')
    expect(note).toContain('margin-top: var(--nds-space-12);')
    expect(ruleOf(basket, '.fw-bk-steps-note')).toContain('font-size: var(--nds-font-size-md);')
  })

  it('Handover: the six tiles\' words 16 px at 76 high (P `.fbtn2`), never the large floor size', () => {
    const tile = ruleOf(hand, '.nds-floor-btn.fw-hand-tile')
    expect(tile).toContain('font-size: var(--nds-density-font-label);')
    expect(tile).toContain('min-height: 4.75rem;')
    expect(tile).toContain('line-height: 1.2;')
  })

  it('Handover: Voice 16 px, 16 px each side, 8 px to its icon (≈114 wide, P `.fbtn2.inl`), 56 high', () => {
    const voice = ruleOf(hand, '.nds-floor-btn.fw-hand-voice')
    expect(voice).toContain('font-size: var(--nds-density-font-label);')
    expect(voice).toContain('padding: 0 var(--nds-space-16);')
    expect(voice).toContain('gap: var(--nds-space-8);')
    expect(voice).toContain('min-height: 56px;')
  })

  it('Handover: Save\'s words 24 px from 720 px wide (with its 88); a phone keeps the big button\'s 21 (P\'s phone)', () => {
    expect(hand).toMatch(/@media \(min-width: 720px\) \{\s*\.nds-floor-btn\.nds-floor-btn\.fw-bk-big\.fw-hand-save \{\s*min-height: 5\.5rem;\s*font-size: 1\.5rem;\s*\}\s*\}/)
    expect(ruleOf(basket, '.nds-floor-btn.nds-floor-btn.fw-bk-big')).toContain('font-size: 1.3125rem;')
  })
})

describe('step 4 — Tell the office at the prototype\'s room and px (W-91 (h2); P/fplus.js:171-173, v2.css:1132 `.fbtn2.inl`, :1156 `.fhandin`)', () => {
  const view = src('./me/view/TellOfficeWindow.tsx')
  const me = src('./me/me.css')
  const help = src('./basket/help/help2.css')

  it('"What is it about?" is the floor window\'s ONE question part: semibold 600, 18 px on a 26 px line box (never the bold subtitle)', () => {
    expect(view).toContain("<p className=\"fw-h2-q\">{t('tell.what')}</p>")
    expect(view).not.toContain('fw-floor-subtitle')
    expect(view).toContain("import '../../basket/help/help2.css'")
    expect(help).toMatch(/\.fw-h2-lead,\n\.fw-h2-q \{[^}]*font-size: var\(--nds-density-font-body\);[^}]*line-height: 1\.45;/)
    expect(help).toMatch(/\n\.fw-h2-q \{\n {2}font-weight: var\(--nds-font-weight-semibold\);/)
  })

  it('the Voice row 28 px under the tiles and the two sends 28 px under that (the window\'s gap 14 + 14)', () => {
    expect(ruleOf(me, '.fw-tell-say')).toContain('margin-top: var(--nds-space-14);')
    expect(ruleOf(me, '.fw-me-tiles.fw-tell-send')).toContain('margin-top: var(--nds-space-14);')
    expect(view).toMatch(/<div className="fw-me-tiles fw-tell-kinds"[\s\S]*<div className="fw-tell-say">[\s\S]*<div className="fw-me-tiles fw-tell-send"/)
    expect(view).toContain('<div className="fw-h2-window">{body}</div>')
  })

  it('Voice 16 px, 16 px each side, 8 px to its icon (≈114 wide), 56 high; the field\'s words 17 px', () => {
    const mic = ruleOf(me, '.fw-tell-say > .fw-tell-mic')
    expect(mic).toContain('font-size: var(--nds-density-font-label);')
    expect(mic).toContain('padding: 0 var(--nds-space-16);')
    expect(mic).toContain('gap: var(--nds-space-8);')
    expect(mic).toContain('min-height: 56px;')
    expect(ruleOf(me, '.fw-tell-words > input')).toContain('font-size: 17px;')
  })
})

describe('step 5 — the floor windows\' body: parts 14 px apart (W-19 (h3), W-6; P v2.css:851 `.mbody{gap:14px}`), the Problem window\'s Photo · Voice 24 px under the kinds', () => {
  const help = src('./basket/help/help2.css')
  const view = src('./basket/help/view/HelpWindowView.tsx')

  it('the window body: 14 px between its parts (it was the floor density\'s 16)', () => {
    const body = ruleOf(help, '.fw-h2-window')
    expect(body).toContain('gap: var(--nds-space-14);')
    expect(body).not.toContain('--nds-density-gap')
  })

  it('"What do you need?" keeps P\'s 28 above it (the gap 14 + 14)', () => {
    expect(ruleOf(help, '.fw-h2-window > .fw-h2-grid + .fw-h2-q')).toContain('margin-top: var(--nds-space-14);')
  })

  it('the Problem window\'s Photo · Voice row: 10 px more below the five kinds (14 + 10 = 24, P floor.js:137 style="margin-top:10px")', () => {
    expect(ruleOf(help, '.fw-h2-window > .fw-h2-grid + .fw-h2-grid.fw-h2-media')).toContain('margin-top: var(--nds-space-10);')
    // the row is the kinds' next sibling inside the window body (the rule's `+` reaches it); the Ask window never draws it
    expect(view).toMatch(/aria-label=\{t\(ask \? 'ask\.question' : 'problem\.question'\)\}>[\s\S]*?<\/div>\s*\)\}\s*\{damaged \|\| unclear \? \(\s*<div className="fw-h2-grid fw-h2-media"/)
    expect(view).toContain("const damaged = ask ? null : (model.tiles.find((tile) => tile.code === 'DAMAGED') ?? null)")
  })
})

describe('step 6 — a basket chat opens at its NEWEST message: a photo that loads after the jump to the end keeps the feed at its end (look7-A)', () => {
  // owr-s5-27 step 1 moved these pins to the feed's hold (FeedHold): `held` + where it stood (`top`), no longer the place a scroll read
  const was = (held: boolean, top: number): FeedHold => ({ held, top })

  it('at its end: what lies below the top of the view fits in the view (2 px of slack)', () => {
    expect(atFeedEnd(400, 400)).toBe(true)
    expect(atFeedEnd(402, 400)).toBe(true)
    expect(atFeedEnd(403, 400)).toBe(false)
    // a feed shorter than its room (nothing to scroll) stands at its end too
    expect(atFeedEnd(250, 400)).toBe(true)
  })

  it('a photo loaded under a feed that stood at its end: the feed goes to its end again, and keeps that place', () => {
    // the jump to the end ran on 600 px of words (the photos had no height): scrollTop 200, 400 high → 400 from the end
    const feed = { scrollTop: 200, scrollHeight: 1200, clientHeight: 400 }
    const kept = keptAtEnd(feed, was(true, 200))
    expect(feed.scrollTop).toBe(1200)
    expect(kept).toEqual({ held: true, top: 1200 })
    // a feed shorter than its room when it opened (it stood at the TOP = its end): the grown feed goes to its end
    const short = { scrollTop: 0, scrollHeight: 900, clientHeight: 400 }
    keptAtEnd(short, was(true, 0))
    expect(short.scrollTop).toBe(900)
  })

  it('a feed the person scrolled up (or a jump to a message moved) stays where it is', () => {
    const feed = { scrollTop: 100, scrollHeight: 1200, clientHeight: 400 }
    expect(keptAtEnd(feed, was(false, 100))).toEqual({ held: false, top: 100 })
    expect(feed.scrollTop).toBe(100)
    // moved up from where it stood held (the scroll not heard yet): let go, not pulled back
    expect(keptAtEnd(feed, was(true, 800))).toEqual({ held: false, top: 100 })
    expect(feed.scrollTop).toBe(100)
  })

  it('the feed hears every picture that loads under it (load does not bubble: the capture phase), and lets go when it goes', () => {
    const view = src('./chat/view/Conversation.tsx')
    expect(view).toContain("element.addEventListener('load', onLoad, true)")
    expect(view).toContain("element.removeEventListener('load', onLoad, true)")
    // owr-s5-27 step 1: a picture's load keeps a HELD feed at its end (keep → keptAtEnd(element, hold.current))
    expect(view).toContain('if (event.target instanceof HTMLImageElement) keep()')
    expect(view).toContain('hold.current = keptAtEnd(element, hold.current)')
    // the jump to the end on opening stays as it was (owr-s5-8)
    expect(view).toContain('const place = feedPlaceOf(was, { key: model.key, first, last }, element.scrollHeight)')
    // the photo has no size of its own until it loads (why the end moved): its picture's size, at most 260
    expect(src('./chat/chat.css')).toMatch(/\.fw-fchat-photo img \{[^}]*block-size: auto;[^}]*max-block-size: 260px;/)
  })
})

describe('step 7 — the home with no network keeps this person\'s last lists read on this visit, under the foot line (W-84; P keeps its list)', () => {
  it('nothing read yet on this visit: the home\'s own offline state ("No network: the baskets show when it is back.")', () => {
    expect(offlineHomeOf('w-nobody-yet')).toEqual({ state: 'offline' })
    expect(offlineHomeOf(null)).toEqual({ state: 'offline' })
  })

  it('this person\'s last read: the lists and when they were read (its pictures\' age) — never another person\'s', () => {
    const home = basketHome()
    keepHome('w-omar', home, 1_000)
    expect(offlineHomeOf('w-omar')).toEqual({ state: 'ready', home, at: 1_000 })
    expect(offlineHomeOf('w-tilde')).toEqual({ state: 'offline' })
    // the next person's read takes the place (ONE kept read on the device): the one before is not shown to anybody else
    const other = basketHome({ here: [] })
    keepHome('w-tilde', other, 2_000)
    expect(offlineHomeOf('w-tilde')).toEqual({ state: 'ready', home: other, at: 2_000 })
    expect(offlineHomeOf('w-omar')).toEqual({ state: 'offline' })
  })

  it('page memory only: nothing written to the device\'s storage, nothing sent', () => {
    const kept = src('./basket/home/kept.ts')
    expect(kept).not.toMatch(/localStorage|sessionStorage|indexedDB|fetch\(|ApiClient|floorRead/)
    expect(kept).toContain("import type { BasketHome } from '../api'")
    expect(kept).toContain('let kept: { readonly person: string; readonly home: BasketHome; readonly at: number } | null = null')
  })

  it('the home keeps each read of the signed-in person and draws the kept one with no network (before a try, and when the try finds none)', () => {
    const view = src('./basket/home/BasketHome.tsx')
    expect(view).toContain('if (!navigator.onLine) return setLoad(offlineHomeOf(person))')
    expect(view).toContain('keepHome(person, answer.value, at)')
    expect(view).toContain("setLoad(answer.problem.kind === 'offline' ? offlineHomeOf(person) : { state: 'unavailable' })")
    // the kept read is the home's own `ready` state: the lists drawn as read, the foot line is the frame's (owr-s5-25 step 7)
    // pin moved (fix round 21 Dec, FR-4 R3 #11): the line says what the device is (this phone / this tablet / this device)
    expect(src('./frame/view/FloorFrameView.tsx')).toContain("<FloorOfflineLine online={reachable} waiting={frame.pending} device={frame.device ?? 'device'} />") // owr-a-gh5 (pin moved: A10)
  })
})

describe('step 8 — P\'s shield WITH its check, and Will be late\'s info icon 3 px lower (W-90 (h5) (h6); P sprite `i-shield`, v2.css:1149 `.fq-n .ic`)', () => {
  // The prototype's `shield` (its sprite `i-shield`) draws the shield AND the check path `m9 12 2 2 4-4`: lucide ShieldCheck.
  it('each place P draws it: the handover\'s Quality tile, the handover note\'s Quality chip, the quality card\'s "Clean and complete"', () => {
    for (const [file, map] of [['./leader/view/HandoverWindowView.tsx', 'const ICONS'], ['./leader/view/LeaderHomeView.tsx', 'const HAND_ICONS']] as const) {
      const view = src(file)
      expect(view, file).toContain(`${map}: Readonly<Record<HandIcon, typeof TriangleAlert>> = { alert: TriangleAlert, hourglass: Hourglass, sliders: SlidersVertical, layers: Layers, shield: ShieldCheck, more: Ellipsis }`)
      expect(view, file).not.toMatch(/[ {]Shield[,} ]/)
    }
    expect(src('./leader/handover.ts')).toContain("QUALITY: 'shield',")
    // The shield is Armour's in the quality card; "Clean" has the eye.
    expect(qcPointIcon({ code: 'ARMOUR', icon: null, photo: false })).toBe(ShieldCheck)
    expect(qcPointIcon({ code: 'CLEAN', icon: null, photo: false })).toBe(Eye)
    expect(src('./basket/dock/QcCard.tsx')).not.toMatch(/[ {]Shield[,} ]/)
  })

  it('Will be late\'s note: its info icon 3 px down, beside the first line of the 22 px line box', () => {
    const basket = src('./basket/basket.css')
    expect(ruleOf(basket, '.fw-bk-late > .fw-bk-steps-note > svg')).toContain('margin-top: var(--nds-space-3);')
    expect(ruleOf(basket, '.fw-bk-steps-note > svg')).toContain('height: 1.125rem;')
    expect(src('./basket/leader/LateWindow.tsx')).toMatch(/<p className="fw-bk-steps-note is-start">\s*<Info aria-hidden="true" \/>/)
  })
})

describe('step 9 — Give a basket\'s three-line row as P\'s `.fb` (W-89 (r); P v2.css:298-299 `.fb .fsub{margin-top:3px}`, `.fb .fst{margin-top:8px}`)', () => {
  const css = src('./leader/leader.css')
  const parts = src('./leader/view/parts.tsx')

  it('the card\'s text: no even gap; the label 3 px under the name on a 22 px line box; the chips 8 px under the label', () => {
    const text = ruleOf(css, '.fw-ld-card .fw-ld-row-text')
    expect(text).toContain('flex: 1 1 auto;')
    expect(text).toContain('gap: 0;')
    const sub = ruleOf(css, '.fw-ld-card .fw-ld-row-text > .fw-rw-sub')
    expect(sub).toContain('margin-top: var(--nds-space-3);')
    expect(sub).toContain('line-height: 1.45;')
    expect(ruleOf(css, '.fw-ld-card .fw-ld-row-text > .fw-ld-chips')).toContain('margin-top: var(--nds-space-8);')
    // every other row text keeps its even 4 px
    expect(ruleOf(css, '.fw-ld-row-text')).toContain('gap: var(--nds-space-4);')
  })

  it('the three lines are the row text\'s own children (the `>` rules reach them): the name with its size, the label, the chips', () => {
    expect(parts).toMatch(/<span className="fw-ld-row-text">\s*<RowCode look=\{look\} big \/>\s*<RowSub look=\{look\} \/>\s*<RowChips look=\{look\} \/>/)
    expect(src('./basket/row-words.tsx')).toContain("<span className={['fw-rw-sub', className ?? ''].filter(Boolean).join(' ')} dir=\"ltr\">")
    expect(parts).toMatch(/function RowChips[\s\S]*?<span className="fw-ld-chips">/)
  })
})

describe('step 10 — Give to: "Give it to whom?" as P\'s `.b`, the people card 12 px under it, the phone\'s body 12 px (W-97 (3); P/fsteps.js:150, v2.css:1186, q-floor.css:71)', () => {
  const view = src('./leader/view/GiveWindowView.tsx')
  const css = src('./leader/leader.css')

  it('the question is the floor window\'s ONE question part (18 px, semibold, 1.45), its sheet loaded; the old bold class is gone', () => {
    expect(view).toContain("<p className=\"fw-h2-q\">{model.question ?? tb('give.whom')}</p>")
    expect(view).toContain("import '../../basket/help/help2.css'")
    expect(view).not.toContain('fw-ld-give-q')
    expect(css).not.toContain('.fw-ld-give-q')
  })

  it('the window\'s parts 12 px apart (P `.fsteps{gap:12px}`), the card the question\'s next part', () => {
    expect(ruleOf(css, '.fw-floor-dialog-body.fw-ld-give')).toContain('gap: var(--nds-space-12);')
    expect(view).toMatch(/<p className="fw-h2-q">\{model\.question \?\? tb\('give\.whom'\)\}<\/p>\s*<div className="fw-ld-card-box fw-ld-who"/)
    expect(view).toContain('<div className="fw-floor-dialog-body fw-ld-give">')
  })

  it('up to 860 px high (the phone): 10 px apart and the body 12 px above and below — only the window that gives to a person', () => {
    expect(css).toMatch(/@media \(max-height: 860px\) \{\s*\.fw-floor-dialog-body\.fw-ld-give \{\s*gap: var\(--nds-space-10\);\s*\}\s*\.nds-backdrop > \.nds-modal\.fw-floor-dialog > \.nds-modal-b:has\(> \.fw-ld-give > \.fw-ld-who\) \{\s*padding-top: var\(--nds-space-12\);\s*padding-bottom: var\(--nds-space-12\);\s*\}\s*\}/)
    // one weight above BASE's floor window body (shell/base.css), which keeps its 18 everywhere else
    expect(src('../shell/base.css')).toContain('.nds-backdrop > .nds-modal.fw-floor-dialog > .nds-modal-b {\n  padding: 18px 20px;\n}')
  })
})

describe('step 11 — Ask the office: every row of tiles ONE height, the highest tile sets it (W-76 (h-phone); P v2.css:1133 `.acts2{grid-auto-rows:1fr}`)', () => {
  const css = src('./leader/leader.css')

  it('the grid\'s rows share one height (the lone last tile as high as the two-line one above it)', () => {
    const grid = ruleOf(css, '.fw-ld-need-grid')
    expect(grid).toContain('grid-auto-rows: 1fr;')
    expect(grid).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));')
    // the odd last tile still takes the whole row; each tile still at least 76 high
    expect(ruleOf(css, '.fw-ld-need-grid > :last-child:nth-child(odd)')).toContain('grid-column: 1 / -1;')
    expect(ruleOf(css, '.nds-floor-btn.fw-ld-need-tile')).toContain('min-height: 4.75rem;')
    expect(src('./leader/view/TeamAskWindowView.tsx')).toContain('<div className="fw-ld-need-grid" role="group" aria-label={tl(\'leader.askOffice\')}>')
  })
})

describe('step 12 — My record: a Start worded by its department, a Change all move one row per basket, as P (F6 (3); P/core.js:572, P/fsteps.js:104)', () => {
  const CODE = 'BN-EX-0001J2-2'
  const OTHER = 'BN-EX-0001J3-1'
  const at = new Date(Date.parse('2026-12-01T10:00:00.000Z'))
  const CUT = recordDeptOf({ no: 2, shortName: 'Cutting' })
  const STITCH = recordDeptOf({ no: 4, shortName: 'Stitching' })
  const MANY = { bundleIds: ['b-1', 'b-2'], toOperationId: 'op-4', kind: 'FORWARD' }
  const model = (record: MeModel['record']): MeModel => ({ name: 'Omar Example', role: 'WORKER', profile: null, state: 'ready', departments: [], department: null, languageName: 'English', settings: { large: false, sound: true }, record, locale: 'en', jobs: [] })
  const draw = (m: MeModel) => renderToString(createElement(FloorWordsProvider, { locale: 'en' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2', 'floor-basket']) }, createElement(MeView, { model: m, onAction: () => undefined }))))
  const recordOf = (html: string) => html.slice(html.indexOf('id="fw-me-record"'))
  const inOrder = (line: string, words: readonly string[]) => words.reduce<number[]>((found, word) => [...found, line.indexOf(word, (found[found.length - 1] ?? -1) + 1)], []).every((index) => index >= 0)

  it('a sent Start / resume keeps the department it was shown at; the row\'s word is that department (never for a pause or a Done)', () => {
    const start = sentEntryOf('production.scan.start', { code: CODE, workOrderOperationId: 'op-2' }, 'e-1', 'w-1', at, { atDept: CUT })
    expect(start).toEqual({ id: 'e-1', kind: 'production.scan.start', code: CODE, step: null, atDept: { no: 2, name: 'Cutting' }, occurredAt: at.toISOString(), workerId: 'w-1' })
    expect(myRecordOf([], 'w-1', [start])[0]).toMatchObject({ what: 'basket', from: 'waiting', to: 'working', atDept: { no: 2, name: 'Cutting' }, code: CODE })
    expect(sentAtOf({ kind: 'production.scan.resume', atDept: CUT })).toEqual(CUT)
    expect(sentAtOf({ kind: 'production.scan.pause', atDept: CUT })).toBeNull()
    expect(sentAtOf({ kind: 'production.scan.report', atDept: CUT })).toBeNull()
    expect(sentAtOf({ kind: 'production.scan.start', atDept: { no: 'x' } })).toBeNull()
    // none noted (an older entry, the Operation screen, the sign-in's resume): "Basket", as before
    expect(myRecordOf([], 'w-1', [sentEntryOf('production.scan.start', { code: CODE }, 'e-2', 'w-1', at)])[0]).toMatchObject({ what: 'basket', atDept: null })
  })

  it('Me draws a Start: "Cutting" · "B-0001J2" · Waiting → Working — never "Basket"', () => {
    const line = recordOf(draw(model(myRecordOf([], 'w-1', [sentEntryOf('production.scan.start', { code: CODE }, 'e-1', 'w-1', at, { atDept: CUT })]))))
    expect(line).toContain('<span class="fw-me-logwhat"><bdi>Cutting</bdi></span>')
    expect(line).not.toContain('>Basket<')
    expect(inOrder(line, ['Cutting', 'B-0001J2', 'Waiting', 'lucide-arrow-right', 'Working', 'At the office'])).toBe(true)
  })

  it('a Change all group keeps each basket (code + where the window showed it) and where they go; the record draws one row per basket', () => {
    const baskets = sentBasketsOfGroup([{ bundleId: 'b-1', code: CODE, steps: route(1) }, { bundleId: 'b-2', code: OTHER, steps: route(3) }, { bundleId: 'b-3', code: 'BN-EX-0009-1', steps: route(2) }], ['b-1', 'b-2'], 'en')
    // owr-s5-39 step 8: each kept department keeps its id too (the route's departments have one), so My record names it in the language of now
    expect(baskets).toEqual([{ code: CODE, fromDept: { no: 2, name: 'Cutting', id: 'dept-2' } }, { code: OTHER, fromDept: { no: 4, name: 'Stitching', id: 'dept-4' } }])
    // every step reported: Ready to ship
    expect(sentBasketsOfGroup([{ bundleId: 'b-1', code: CODE, steps: route(6) }], ['b-1'], 'en')).toEqual([{ code: CODE, fromDept: 'READY' }])
    const entry = sentEntryOf('production.baskets.move', MANY, 'e-9', 'w-1', at, { baskets, toDept: recordDeptOf({ no: 5, shortName: 'Quality' }) })
    expect(entry.code).toBeNull()
    const rows = myRecordOf([], 'w-1', [entry])
    expect(rows.map((row) => [row.id, row.what, row.code, row.fromDept, row.toDept])).toEqual([
      ['e-9#1', 'basket', CODE, { no: 2, name: 'Cutting', id: 'dept-2' }, { no: 5, name: 'Quality' }],
      ['e-9#2', 'basket', OTHER, { no: 4, name: 'Stitching', id: 'dept-4' }, { no: 5, name: 'Quality' }],
    ])
    const html = recordOf(draw(model(rows)))
    expect(html.match(/class="fw-me-logi"/g)).toHaveLength(2)
    expect(inOrder(html, ['Basket', 'B-0001J2', 'Cutting', 'Quality', 'Basket', 'B-0001J3', 'Stitching', 'Quality'])).toBe(true)
    expect(html).not.toContain('Moved')
  })

  it('no baskets or no target noted, junk in storage, or not a move: one row as before', () => {
    expect(sentBasketsOf({ kind: 'production.baskets.move', baskets: [{ code: '' }, 7, null] })).toBeNull()
    expect(sentBasketsOf({ kind: 'production.scan.report', baskets: [{ code: CODE, fromDept: CUT }] })).toBeNull()
    expect(sentBasketsOf({ kind: 'production.baskets.move', baskets: [{ code: CODE, fromDept: 'junk' }] })).toEqual([{ code: CODE, fromDept: null }])
    const noTarget = sentEntryOf('production.baskets.move', MANY, 'e-8', 'w-1', at, { baskets: [{ code: CODE, fromDept: CUT }] })
    expect(myRecordOf([], 'w-1', [noTarget]).map((row) => [row.id, row.what])).toEqual([['e-8', 'moved']])
    expect(myRecordOf([], 'w-1', [sentEntryOf('production.baskets.move', MANY, 'e-7', 'w-1', at)]).map((row) => row.what)).toEqual(['moved'])
  })

  it('a move\'s note stands only when EVERY basket moved (a basket that stays went nowhere; the answer does not say which)', () => {
    const note = { baskets: [{ code: CODE, fromDept: CUT }], toDept: STITCH }
    expect(movedNoteOf({ ok: true, value: { groupId: 'g-1', moved: 2, stay: 0, stayWords: [] } }, note)).toBe(note)
    expect(movedNoteOf({ ok: true, value: { groupId: 'g-1', moved: 1, stay: 1, stayWords: ['made up'] } }, note)).toEqual({})
    expect(movedNoteOf({ ok: true, value: { groupId: 'g-1', moved: 0, stay: 1, stayWords: ['made up'] } }, note)).toEqual({})
    expect(movedNoteOf({ ok: false, problem: { kind: 'offline' } }, note)).toEqual({})
  })

  it('the online-first path takes a note made from the answer; the screens give theirs (the body sent is the same)', async () => {
    const kept: unknown[] = []
    const queue = { enqueue: async () => { throw new Error('not queued') }, remember: (...args: unknown[]) => void kept.push(args) }
    await onlineFirst(queue as never, { online: true, kind: 'production.baskets.move', payload: MANY, attempt: async () => ({ ok: true as const, moved: 2 }), note: (answer) => (answer.ok ? { toDept: STITCH } : {}) })
    expect((kept[0] as unknown[])[1]).toEqual(MANY)
    expect((kept[0] as unknown[])[3]).toEqual({ toDept: STITCH })
    expect(src('./queue/online-first.ts')).toContain("typeof action.note === 'function' ? action.note(answer) : action.note")
    expect(src('./tasks/scans/api.ts')).toContain('attempt: (clientScanId) => postTiming(api, route, clientScanId, body), ...(note ? { note } : {}) })')
    const page = src('./basket/page/BasketPage.tsx')
    expect(page).toContain("const note = route === 'pause' ? undefined : { atDept: recordDeptOf(stepBarOf(view, locale).now?.dept ?? null) }")
    // owr-s5-ov-c2a (pin moved; C35): the body is made first, the call names the client id (a refused Start is sent again under it).
    expect(page).toContain('const body = { code: view.basket.code, workOrderOperationId: operationId, ...kindReasonFor(operationId, route) }')
    expect(page).toContain('timingOrKeep(api, queue, online, route, body, note, clientScanId)')
    const steps = src('./basket/steps/StepsWindow.tsx')
    expect(steps).toContain('const note = { baskets: sentBasketsOfGroup(chosen, group.bundleIds, locale), toDept }')
    expect(steps).toMatch(/moveBaskets\(api, queue, online, \{ bundleIds: group\.bundleIds[^\n]*\}, note\)/)
  })
})
