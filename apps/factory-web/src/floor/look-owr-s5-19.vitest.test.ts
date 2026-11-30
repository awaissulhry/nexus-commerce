import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import type { BasketTeam } from './basket/api'
import { basketNameOf } from './basket/model'
import { UndoBar } from './basket/undo/view/UndoBar'
import { givePeopleOf } from './leader/give'

/**
 * owr-s5-19 — the floor's last look differences (look/S5.md rows named per block). Written, run at the end (Owner rule "checks only at
 * the end"). Made-up codes and names only.
 */

const FLOOR = fileURLToPath(new URL('./', import.meta.url))
const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

function filesUnder(folder: string, test: (name: string) => boolean): string[] {
  const out: string[] = []
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) out.push(...filesUnder(path, test))
    else if (test(name)) out.push(path)
  }
  return out
}

const CODE = 'BN-NZ-0001J2-2'
const draw = (element: ReactElement, namespaces: readonly string[] = ['floor', 'floor-basket']) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [...namespaces]) }, element))

describe('step 2 — a floor window names the basket by its NAME, never its card code (W-14 (t), W-98 (t), W-6, W-97 (1))', () => {
  it('the name is "B-" and the running part of the card code (the print\'s rule)', () => {
    expect(basketNameOf(CODE)).toBe('B-0001J2')
  })

  it('the Steps window: "Steps · B-0001J2" for one basket (its route editor too); an order keeps its number', () => {
    const steps = src('./basket/steps/StepsWindow.tsx')
    expect(steps).toContain("tb('steps.title', { code: basketNameOf(one.basket.code) })")
    expect(steps).toContain("tb('steps.title', { code: basketNameOf(target.code) })")
    expect(steps).toContain("tb('route.titleOf', { code: one ? basketNameOf(one.basket.code) : orderWord })")
    expect(steps).toContain("tb('steps.title', { code: orderWord })")
    expect(steps).not.toContain("{ code: one.basket.code }")
  })

  it('the Problem and Ask window: "Problem · B-0001J2", the name beside the picture, "Already told for B-…"', () => {
    const help = src('./basket/help/view/HelpWindowView.tsx')
    expect(help).toContain('const name = basketNameOf(model.basket.code)')
    expect(help).toContain("t(ask ? 'ask.title' : 'problem.title', { code: name })")
    expect(help).toContain('<bdi className="fw-h2-code">{name}</bdi>')
    expect(help).toContain("t('window.already', { code: basketNameOf(step.basketCode) })")
  })

  it('Give to…: each person\'s held basket by its name ("B-0001J2", not the card code); a free person holds none', () => {
    // givePeopleOf reads only the team's people.
    const team = {
      people: [
        { key: 'w-1', name: 'Petra Printer', holds: { bundleId: 'bnd-1', code: CODE } },
        { key: 'w-2', name: 'Omar Operator', holds: { bundleId: 'bnd-2', code: 'SEED-BN-0002' } },
        { key: 'w-3', name: 'Stan Stitcher', holds: null },
      ],
    } as unknown as BasketTeam
    expect(givePeopleOf(team, 'bnd-1', (n) => `Person ${n}`)).toEqual([
      { key: 'w-1', label: 'Petra Printer', holds: 'B-0001J2', current: true },
      { key: 'w-2', label: 'Omar Operator', holds: 'B-0002', current: false },
      { key: 'w-3', label: 'Stan Stitcher', holds: null, current: false },
    ])
    // On the narrowest phones the row keeps the name: a 10 px gap and 16 px words (P q-floor.css:74).
    expect(src('./leader/leader.css')).toContain('@media (max-width: 379px) {\n  .fw-ld-who-row > .nds-floor-btn-label {\n    gap: var(--nds-space-10);\n  }\n  .fw-ld-who-name {\n    font-size: 16px;\n  }\n}')
  })

  it('the other basket windows and hints say the name too: Notes, Photo, the problem\'s photo and voice, Show the place, the step bar, the board\'s step', () => {
    expect(src('./basket/notes/NotesTile.tsx')).toContain("t('notes.title', { code: basketNameOf(read.basket.code) })")
    expect(src('./basket/photo/PhotoTile.tsx').match(/t\('photo\.title', \{ code: basketNameOf\(read\.basket\.code\) \}\)/g)).toHaveLength(2)
    expect(src('./basket/help/ProblemCard.tsx')).toContain("{ code: basketNameOf(read.basket.code) }")
    expect(src('./basket/help/view/SpotWindow.tsx')).toContain("t('spot.title', { code: basketNameOf(basketCode) })")
    expect(src('./basket/page/view/BasketPageView.tsx')).toContain('<StepBar bar={bar} code={name}')
    expect(src('./board/view/BoardView.tsx')).toContain("tb('stepBar.changeLabel', { code: basketNameOf(card.code) })")
  })

  // Kept: a cutting tablet's bundle tickets (tasks/bundles: "Void ticket BN-…") name the printed ticket by its code — no basket screen.
  it('a sweep: no basket screen (basket, leader, board) puts a basket\'s card code into a window\'s title or a hint any more', () => {
    const raw = /\{ code: (?:read\.basket\.code|model\.basket\.code|one\.basket\.code|basketCode|target\.code|card\.code|step\.basketCode) \}/
    const found = ['basket', 'leader', 'board']
      .flatMap((folder) => filesUnder(join(FLOOR, folder), (name) => name.endsWith('.tsx') && !name.includes('.test.')))
      .filter((file) => raw.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(FLOOR.length))
    expect(found).toEqual([])
  })
})

describe('step 3 — the Undo bar after a give: the letters and the first name of who had it → who has it (W-97 (2), S5-13 (2))', () => {
  const give = { kind: 'give' as const, code: CODE, from: 'Omar Operator', to: 'Petra Printer', assignment: { id: 'a-1', version: 1 }, backTo: 'w-1' }

  it('each person as the floor\'s person mark (P fundoBar: pFace + the first name), no person icon, no whole name', () => {
    const html = draw(createElement(UndoBar, { model: { entry: give, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html.match(/class="fw-rw-who"/g)).toHaveLength(2)
    expect(html).toContain('>OO<')
    expect(html).toContain('>PP<')
    expect(html).toContain('<bdi>Omar</bdi>')
    expect(html).toContain('<bdi>Petra</bdi>')
    expect(html.indexOf('<bdi>Omar</bdi>')).toBeLessThan(html.indexOf('<bdi>Petra</bdi>'))
    expect(html).not.toContain('lucide-user-round')
    expect(html).not.toContain('Petra Printer')
    // the basket by its name, as before
    expect(html).toContain('>B-0001J2<')
  })

  it('nobody held it before: only who has it now', () => {
    const html = draw(createElement(UndoBar, { model: { entry: { ...give, from: null, backTo: null }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html.match(/class="fw-rw-who"/g)).toHaveLength(1)
    expect(html).toContain('<bdi>Petra</bdi>')
  })

  it('basket.css: the two people on ONE line, a long first name cut with an ellipsis; the old person-icon rules are gone', () => {
    const css = src('./basket/basket.css')
    expect(css).toContain('.fw-bk-undo-way:has(> .fw-rw-who) {\n  flex-wrap: nowrap;\n}')
    expect(css).toContain('.fw-bk-undo-way > .fw-rw-who > bdi {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}')
    expect(css).not.toContain('.fw-bk-undo-p')
  })
})

describe('step 4 — "Another team for an order" wears the prototype\'s swap icon, arrow-right-left (W-76 (1))', () => {
  it('TeamAskWindowView draws ArrowRightLeft for the swap need (P index.html i-swap), not ArrowLeftRight', () => {
    const view = src('./leader/view/TeamAskWindowView.tsx')
    expect(view).toContain('swap: <ArrowRightLeft />')
    expect(view).not.toContain('ArrowLeftRight')
    expect(src('./leader/team-card.ts')).toContain("{ kind: 'TEAM', key: 'needTeam', icon: 'swap' }")
  })
})
