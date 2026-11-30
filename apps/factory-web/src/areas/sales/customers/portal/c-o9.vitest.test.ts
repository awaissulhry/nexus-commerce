import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { chipClassOf } from '../../../_shared/record-frame/band-chip'

/**
 * owr-s2-10c (look round 2 Batch F row C-O9; prototype rec.js:246-252) — the customer's Portal settings: the four cards in the design's two
 * columns whatever their heights (left Portal, What they see; right Production, Asks that wait for the customer), and "Has a login" as the
 * design's emerald flag (the DS success pill is blue in this theme). The per-order waits of "Asks that wait for the customer" still wait for
 * the S2 SERVER read (shared-asks 07:27 → 08:45: proposed for owr-s2-9c): the card stays calm with our asks. Written, not run.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('C-O9: the design’s two columns and the emerald "Has a login"', () => {
  it('two explicit columns in the design’s order (never the column flow that let a tall Portal card push What they see right)', () => {
    const view = read('./view/PortalDesignCards.tsx')
    const cols = view.indexOf('<div className="fw-pd-cols">')
    expect(cols).toBeGreaterThan(-1)
    expect(view).not.toContain('<div className="fw-sec-flow">')
    const order = ['<PortalCard model={model} actions={actions} />', '<SeeCard model={model} actions={actions} />', '<div className="fw-pd-col">\n        {model.limits ? <ProductionCard', '<AsksCard model={model} actions={actions} />']
    for (let index = 1; index < order.length; index += 1) expect(view.indexOf(order[index]!, cols), order[index]).toBeGreaterThan(view.indexOf(order[index - 1]!, cols))
    const css = read('./portal.css')
    expect(css).toContain('.fw-pd-cols {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));')
    expect(css).toContain('@container pt (max-width: 859px)')
  })

  it('"Has a login" wears the band’s emerald flag; an invited or suspended person keeps its own tone', () => {
    expect(read('./view/PortalDesignCards.tsx')).toContain('className={chipClassOf(STATUS_TONE[person.status])}')
    expect(chipClassOf('success')).toBe('fw-band-chip is-emerald')
    expect(chipClassOf('info')).toBe('fw-band-chip is-blue')
    expect(chipClassOf('warning')).toBe('fw-band-chip is-yellow')
  })
})
