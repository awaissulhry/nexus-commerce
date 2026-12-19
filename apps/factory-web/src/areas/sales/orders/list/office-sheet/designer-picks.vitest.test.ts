import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render } from '../../../../../lib/record-thread/parts/testing'
import { DesignerPicks } from './windows/GiveDesignerWindow'

/**
 * ds-controls 2026-12-19 (PR-C; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — "Give to the
 * designer" lists the designers as DS RadioCards (they were hand-made `<button role="radio">` rows: a Tab stop each, no arrow keys).
 * The keys are the browser's own radio group: every person a native radio of ONE `name`, at most one checked, no Tab stop of their own
 * — Tab reaches the group once, the arrows move and pick, Space picks. Made-up people only.
 */

const PEOPLE = [
  { id: 'user-1', name: 'Ada Example', me: true },
  { id: 'user-2', name: 'Bea Example', me: false },
]

const draw = (picked: string | null) => render(createElement(DesignerPicks, { people: PEOPLE, picked, label: 'Who works on the graphics', me: 'you', onPick: () => undefined }))

describe('Give to the designer — the people are DS RadioCards in ONE radio group', () => {
  it('nothing picked: two DS RadioCards, two native radios of one name, none checked, no Tab stop of their own', () => {
    const html = draw(null)
    expect(html).toContain('<div class="fw-osp-pick" role="radiogroup" aria-label="Who works on the graphics">')
    expect(html.match(/<label class="nds-radiocard fw-osp-pick-card">/g)).toHaveLength(2)
    const radios = html.match(/<input type="radio"[^>]*>/g) ?? []
    expect(radios).toHaveLength(2)
    for (const radio of radios) {
      expect(radio).toContain('name="fw-osp-designer"')
      expect(radio).not.toContain('tabindex')
      expect(radio).not.toContain('checked')
    }
    expect(html).not.toContain('role="radio"')
    expect(html).not.toContain('<button')
  })

  it('one picked: its radio checked and its card the picked one (`on`); "you" at the end of my own card only', () => {
    const html = draw('user-2')
    expect(html).toContain('<label class="nds-radiocard on fw-osp-pick-card"><input type="radio" name="fw-osp-designer" checked="" value="user-2"/>')
    expect(html).toContain('<label class="nds-radiocard fw-osp-pick-card"><input type="radio" name="fw-osp-designer" value="user-1"/>')
    expect(html.match(/<span class="rc-aside"><span class="fw-osp-muted">you<\/span><\/span>/g)).toHaveLength(1)
    expect(html.indexOf('Ada Example')).toBeLessThan(html.indexOf('rc-aside'))
  })

  it('a pick (the radio\'s change: a click, Space or an arrow key) names that person', () => {
    const onPick = vi.fn()
    const group = DesignerPicks({ people: PEOPLE, picked: null, label: 'Who', me: 'you', onPick }) as ReactElement<{ children: ReactElement<{ onChange: () => void }>[] }>
    group.props.children[1]!.props.onChange()
    expect(onPick).toHaveBeenCalledWith('user-2')
  })

  it('the window draws the group; the picked-row rule of the old buttons is gone (the DS draws the picked card)', () => {
    const view = readFileSync(new URL('./windows/GiveDesignerWindow.tsx', import.meta.url), 'utf8')
    expect(view).toContain("<DesignerPicks people={people} picked={picked} label={t('office.designer.who')} me={t('office.designer.me')} onPick={setPicked} />")
    expect(view).toContain("import { Button, RadioCard } from '@nexus/ui/primitives'")
    const css = readFileSync(new URL('./office-sheet.css', import.meta.url), 'utf8')
    expect(css).not.toContain('.fw-osp-pick-row.is-picked')
    expect(css).toMatch(/\.fw-osp-pick-card \{\s*align-items: center;\s*\}/)
  })
})
