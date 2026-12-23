import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createScopedTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOAT_MS, floatStands } from '../../frame/view/FloatLine'
import { QUALITY, STITCHING } from '../fixtures'
import { doneFloatWords } from '../home/view/BasketHomeView'
import { deptOf } from '../model'
import type { UndoEntry } from './store'
import { UndoBar, undoFloatWords } from './view/UndoBar'

/**
 * owr-s5-17 group E (look rows W-92 (2), W-14 (2); P/ui.js toast 2.6 s; P/fsteps.js:159 move → "B-0405 → Quality", P/app.js:194 done →
 * "B-0405 → Stitching", P/fplus.js:229 give → "B-0405 → Tilde"; P css v2.css:1170–1171 under the floor's top bar, 16 px) — after a move,
 * a give or a Done, the floor's short floating line at the top for 2.6 s; the Done line on the home is that floating line too, never a
 * block in the page; one line, never two. Made-up data.
 */

const tb = createScopedTranslator('en', messagesFor('en', ['floor-basket']), 'floor-basket')
const quality = deptOf(QUALITY, 'en')
const stitching = deptOf(STITCHING, 'en')
const move = (extra: Partial<Extract<UndoEntry, { readonly kind: 'move' }>> = {}): UndoEntry => ({ kind: 'move', groupIds: ['group-1'], code: 'BN-NZ-0001J2-2', count: 1, from: stitching, to: quality, toReady: false, ...extra })
const done = (extra: Partial<Extract<UndoEntry, { readonly kind: 'done' }>> = {}): UndoEntry => ({ kind: 'done', scanId: 'scan-1', code: 'BN-NZ-0001J2-2', from: stitching, to: quality, toReady: false, ...extra })
const give: UndoEntry = { kind: 'give', code: 'B-0431', from: null, to: 'Tilde Lead', assignment: { id: 'assignment-1', version: 1 }, backTo: null }
const bar = (at: number | null | undefined) =>
  renderToString(
    createElement(
      I18nProvider,
      { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) },
      createElement(UndoBar, { model: { entry: move(), busy: false, said: null, ...(at === undefined ? {} : { at }) }, onUndo: () => undefined, onClose: () => undefined }),
    ),
  )
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s5-17 E: the line stands 2.6 s (the prototype\'s toast)', () => {
  it('2600 ms after the change, then gone; nothing said: no line', () => {
    expect(FLOAT_MS).toBe(2600)
    expect(floatStands(1_000, 1_000)).toBe(true)
    expect(floatStands(1_000, 3_599)).toBe(true)
    expect(floatStands(1_000, 3_600)).toBe(false)
    expect(floatStands(null, 1_000)).toBe(false)
    expect(floatStands(undefined, 1_000)).toBe(false)
  })
})

describe('owr-s5-17 E: the words — the basket\'s name → where it went', () => {
  it('a move, many baskets, Ready to ship, kept on the phone; a step with no department says nothing', () => {
    expect(undoFloatWords(move(), tb)).toBe('B-0001J2 → Quality')
    expect(undoFloatWords(move({ code: null, count: 3 }), tb)).toBe('3 baskets → Quality')
    expect(undoFloatWords(move({ to: null, toReady: true }), tb)).toBe('B-0001J2 is ready to ship')
    expect(undoFloatWords(move({ kept: ['client-1'] }), tb)).toBe('B-0001J2: saved here. It goes when the network is back.')
    expect(undoFloatWords(move({ to: null, toReady: false }), tb)).toBeNull()
  })

  it('who checks a restricted order before anything is cut: the work order\'s number, never a basket of the same digits', () => {
    expect(undoFloatWords({ ...give, code: 'WO-DEMO-0003', called: 'WO-DEMO-0003' }, tb)).toBe('WO-DEMO-0003 → Tilde')
  })

  it('a Done, a second Done that moved it on, a Done kept on the phone; a give says who has it now', () => {
    expect(undoFloatWords(done(), tb)).toBe('B-0001J2 → Quality')
    expect(undoFloatWords(done({ scanId: null, groupId: 'group-7' }), tb)).toBe('B-0001J2: moved on to Quality')
    expect(undoFloatWords(done({ scanId: null, kept: 'client-2' }), tb)).toBe('B-0001J2: saved here. It goes when the network is back.')
    // owr-s5-19 step 14 (P/fplus.js:229): moved to the new truth — a give names who has it by the first name.
    expect(undoFloatWords(give, tb)).toBe('B-0431 → Tilde')
  })

  it('the home\'s Done line (a Done that left nothing on the bar): the same words, the department\'s short name only', () => {
    expect(doneFloatWords({ code: 'BN-NZ-0001J2-2', to: stitching, moved: false, saved: false }, tb)).toBe('B-0001J2 → Stitching')
    expect(doneFloatWords({ code: 'BN-NZ-0001J2-2', to: stitching, moved: true, saved: false }, tb)).toBe('B-0001J2: moved on to Stitching')
    expect(doneFloatWords({ code: 'BN-NZ-0001J2-2', to: null, moved: false, saved: false }, tb)).toBe('B-0001J2 is ready to ship')
    expect(doneFloatWords({ code: 'BN-NZ-0001J2-2', to: stitching, moved: false, saved: true }, tb)).toBe('B-0001J2: saved here. It goes when the network is back.')
  })
})

describe('owr-s5-17 E: drawn as the floating line', () => {
  it('the Undo bar: the line while the change is new, none after 2.6 s or with no time', () => {
    expect(bar(Date.now())).toContain('<p class="fw-float" role="status">B-0001J2 → Quality</p>')
    expect(bar(Date.now() - 3_000)).not.toContain('fw-float')
    expect(bar(null)).not.toContain('fw-float')
    expect(bar(undefined)).not.toContain('fw-float')
  })

  it('the home\'s Done line is the floating line, no longer a block in the page; one line, never two', () => {
    const home = source('./../home/view/BasketHomeView.tsx')
    expect(home).toContain('return shown ? <FloatLine words={doneFloatWords(flash, tb)} /> : null')
    expect(home).not.toContain("data-tone={flash.saved ? 'warning' : 'success'}")
    const page = source('../page/BasketPage.tsx')
    expect(page.match(/putFlash\(/g)).toHaveLength(1)
    expect(page).toContain('if (entry) undoStore.put(me.worker.id, entry)\n      else putFlash(flash)')
  })

  it('the store keeps when a change was put; the floor app hands it to the bar', () => {
    expect(source('./store.ts')).toContain('entry: { ...entry, id, personId, at: Date.now(), actKey: newIdempotencyKey() }')
    // video build PR-12: `asks` (the Undo's held give back) follows `at`
    expect(source('../../FloorApp.tsx')).toContain('{ entry: undo.entry, busy: undo.busy, said: undo.said, at: undo.entry?.at ?? null, asks: undo.asks }')
  })

  it('the look: under the floor\'s top bar, centred, dark, 16 px bold, above everything, nothing to tap — by tokens', () => {
    const css = source('../../floor.css')
    const rule = css.slice(css.indexOf('.fw-float {'), css.indexOf('}', css.indexOf('.fw-float {')))
    for (const part of ['position: fixed;', 'inset-block-start: calc(env(safe-area-inset-top, 0px) + 76px);', 'z-index: var(--nds-z-toast);', 'background: var(--nds-tip-bg);', 'color: var(--nds-tip-fg);', 'font-size: 16px;', 'font-weight: var(--nds-font-weight-semibold);', 'pointer-events: none;', 'margin: 0 auto;']) expect(rule, part).toContain(part)
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
