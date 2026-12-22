import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { handPersonOf } from '../../../lib/team-hand/model'
import { hands } from '../hand/fixtures'
import { handCanOf } from '../hand/model'
import { GivenChip, HolderPart, type BasketWindowModel } from './view/BasketWindow'

/**
 * S5 N25 (owner round 2026-12-17; picture office-basket) — what the basket window gained: "Given · Omar · … by Tilde" in its head, the
 * part "Omar has it" with Start for · Done for · Take back, and the link to this basket's history.
 */

const OMAR = handPersonOf(hands(), 'wrk-omar', null)!
const [WORKING, GIVEN] = OMAR.baskets
const can = handCanOf(['production.dispatch.manage', 'production.scan.behalf'])
const host = readFileSync(new URL('./BasketWindowHost.tsx', import.meta.url), 'utf8')
const board = readFileSync(new URL('./BasketsBoardPage.tsx', import.meta.url), 'utf8')
type Holder = NonNullable<BasketWindowModel['holder']>
const part = (holder: Partial<Holder> = {}, locale: 'en' | 'it' = 'en') =>
  render(createElement(HolderPart, { holder: { person: OMAR, basket: GIVEN!, can, ...holder }, historyHref: '/w/demo/production/history?f=basket%3Abundle-0000CJ', wait: null, onHand: () => undefined }), locale)

describe('S5 N25: the basket window', () => {
  it('its head says to whom it is given, when and by whom', () => {
    expect(textOf(render(createElement(GivenChip, { holder: { person: OMAR, basket: GIVEN!, can } })))).toMatch(/^Given · Omar · \d{2}:\d{2} by Tilde$/)
    const office = { ...GIVEN!, give: { ...GIVEN!.give!, by: null } }
    expect(textOf(render(createElement(GivenChip, { holder: { person: OMAR, basket: office, can } })))).toMatch(/^Given · Omar · \d{2}:\d{2}$/)
  })

  it('"Omar has it": Start for, Done for, Take back and the history; taking back does not stop open work', () => {
    const text = textOf(part())
    for (const words of ['Omar has it', 'Start for Omar', 'Done for Omar', 'Take back', 'History of this basket', 'Taking a basket back does not stop the work the person has open on it.']) expect(text).toContain(words)
    expect(part()).toContain('href="/w/demo/production/history?f=basket%3Abundle-0000CJ"')
    expect(textOf(part({}, 'it'))).toContain(CATALOGUE.it['production-hand']!['basket.history']!)
  })

  it('he works on it: Start for is held and a line says why; a whole step says what goes back', () => {
    expect(textOf(part({ basket: WORKING! }))).toContain('They work on it already.')
    expect(textOf(part({ basket: { ...GIVEN!, give: { ...GIVEN!.give!, wholeStep: true } } }))).toContain('every basket of that step goes back')
    expect(textOf(part())).not.toContain('every basket of that step goes back')
  })

  it('without a right the act stays in its place, held', () => {
    const html = part({ can: handCanOf([]) })
    expect(html.match(/aria-disabled="true"|disabled=""/g)!.length).toBeGreaterThanOrEqual(3)
  })

  it('the container: the read, the engine, and the window closes before the toast offers its Undo', () => {
    expect(host).toContain('readHands(api, { bundleId: card.bundleId })')
    expect(host).toContain('onDone: onClose,')
    expect(host).toContain('{hand.windows}')
    expect(board).not.toContain('ToastProvider') // the shell's one place for messages (lib/undo/place.tsx)
  })
})
