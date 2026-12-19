import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { Check } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { ReaderProvider } from '../i18n/provider'
import { render } from '../record-thread/parts/testing'
import { ChoiceCard } from './view/ChoiceCard'
import { ClaimWindowBody, type ClaimWindowModel } from './view/ClaimWindow'

/**
 * ds-controls 2026-12-19 (PR-C; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — the claim window's
 * two picks (both doors) and the portal's "I paid" picks are the DS RadioCard with the DS's own radio (they were a hand-drawn
 * `.fw-pord-choice-r` radio). The keys are the browser's own radio group: every pick a native radio of ONE `name`, one of them checked,
 * no Tab stop of their own (no tabindex) — so Tab reaches the group once, the arrows move and pick, Space picks. Made-up data only.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

const model = (over: Partial<ClaimWindowModel> = {}): ClaimWindowModel => ({
  open: true,
  title: 'SEED-SO-0101 · Spring kit 2026',
  kind: 'COMPLAINT',
  pieces: { state: 'ready', rows: [] },
  pieceKey: '',
  reasons: [],
  reasonCode: '',
  channel: null,
  text: '',
  held: null,
  busy: false,
  failed: null,
  ...over,
})
const draw = (over: Partial<ClaimWindowModel> = {}, reader: 'office' | 'outside' = 'office') =>
  render(createElement(ReaderProvider, { reader, children: createElement(ClaimWindowBody, { model: model(over), actions: { onClose: () => undefined } }) }))

describe('the claim window\'s picks are the DS RadioCard (both doors)', () => {
  for (const reader of ['office', 'outside'] as const) {
    it(`${reader}: two DS RadioCards in ONE named radio group; the DS radio, never a hand-drawn one`, () => {
      const html = draw({}, reader)
      expect(html).toMatch(/<div class="fw-pord-choices" role="radiogroup" aria-label="[^"]+">/)
      expect(html.match(/<label class="nds-radiocard[^"]*fw-pord-choice"/g)).toHaveLength(2)
      const radios = html.match(/<input type="radio"[^>]*>/g) ?? []
      expect(radios).toHaveLength(2)
      for (const radio of radios) {
        expect(radio).toContain('name="claim-kind"')
        expect(radio).not.toContain('tabindex')
        expect(radio).not.toContain('class=')
      }
      expect(radios.filter((radio) => radio.includes('checked=""'))).toEqual([expect.stringContaining('value="COMPLAINT"')])
      expect(html).not.toContain('role="radio"')
      expect(html).not.toContain('fw-pord-choice-r')
    })
  }

  it('the other kind picked: RETURN is the checked radio and its card is the picked one (`on`)', () => {
    const html = draw({ kind: 'RETURN' })
    expect(html).toMatch(/<label class="nds-radiocard on mark-end lead fw-pord-choice">(?:(?!<\/label>)[\s\S])*<input type="radio" name="claim-kind" checked="" value="RETURN"\/><\/label>/)
    expect(html).toMatch(/<label class="nds-radiocard mark-end lead fw-pord-choice">(?:(?!<\/label>)[\s\S])*<input type="radio" name="claim-kind" value="COMPLAINT"\/><\/label>/)
  })
})

describe('ChoiceCard — the ONE card part (claim window and "I paid")', () => {
  it('a pick (the radio\'s change: a click, Space or an arrow key) calls onPick; the card is the DS RadioCard: its tile `leading`, its radio at the end', () => {
    const onPick = vi.fn()
    const card = ChoiceCard({ name: 'notice-mode', value: 'part', on: false, icon: Check, title: 'Another amount', line: 'You paid a part.', onPick }) as ReactElement<{ onChange: () => void; checked: boolean; selected: boolean; name: string; markAt: string; leading: ReactElement; aside?: unknown }>
    expect(card.props.name).toBe('notice-mode')
    expect(card.props.checked).toBe(false)
    expect(card.props.selected).toBe(false)
    expect(card.props.markAt).toBe('end')
    expect(card.props.aside).toBeUndefined()
    card.props.onChange()
    expect(onPick).toHaveBeenCalledTimes(1)
    const html = render(createElement(ChoiceCard, { name: 'notice-mode', value: 'part', on: true, icon: Check, title: 'Another amount', line: 'You paid a part.' }))
    // ds-controls PR-D: the markup is the design's order — the tile, the words, the radio on the right.
    expect(html).toMatch(/^<label class="nds-radiocard on mark-end lead fw-pord-choice"><span class="rc-lead"><span class="fw-pord-choice-i" aria-hidden="true"><svg[\s\S]*?<\/svg><\/span><\/span><span class="rc-body"><span class="rc-title">Another amount<\/span><span class="rc-desc">You paid a part.<\/span><\/span><input type="radio" name="notice-mode" checked="" value="part"\/><\/label>$/)
  })

  it('"I paid" draws its two picks with the same part; no radio of its own', () => {
    const money = read('../../portal/customer/orders/view/MoneyTab.tsx')
    expect(money).toContain("import { ChoiceCard } from '../../../../lib/order-claim/view/ChoiceCard'")
    expect(money).toContain('<div className="fw-pord-choices" role="radiogroup" aria-label={page(\'money.mode.label\')}>')
    expect(money).not.toContain('type="radio"')
    expect(read('./view/ChoiceCard.tsx')).toContain("import { RadioCard } from '@nexus/ui/primitives'")
  })

  it('the card\'s CSS moves nothing (PR-D: the DS places the tile and the radio); the radio\'s place, size, colours and focus stay the DS\'s', () => {
    const css = read('./claim-window.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/\border:/)
    expect(css).not.toContain('rc-aside')
    expect(css).not.toMatch(/\.fw-pord-choice[^{]*input[^{]*\{/)
    expect(css).toContain('.fw-pord-choice.on { border-color: var(--nds-primary); background: var(--nds-primary-soft); }')
  })
})
