import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../../lib/api/errors'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { renderView, textOf } from '../../../../../lib/record-thread/parts/testing'
import { demoStyle, recordModel, REVISIONS, StyleDesign } from '../../demo/fixtures'
import { demoProtectors, PLACEMENTS, PROTECTOR } from './fixtures'
import { cellPatch, draftOf, draftPatch, draftProblems, findingWords, markKey, NO_PROTECTORS, overlapWith, protectorsHeld, shownValue, sizesText, withProtector } from './protectors-model'
import { placementProblem } from './use-protectors'

/** B-W2b-233 (SCR-287): the Protector placement section's rules and words, with made-up data. */

const view = demoProtectors()
const RANGE = view.style.sizes
const [shoulder, elbow, back] = PLACEMENTS as [(typeof PLACEMENTS)[0], (typeof PLACEMENTS)[0], (typeof PLACEMENTS)[0]]

describe('who may change the placement (PRD-074)', () => {
  it('holds without the right, on a frozen revision, on an archived style, under the style’s rule', () => {
    expect(protectorsHeld(view, true)).toBeNull()
    expect(protectorsHeld(view, false)).toBe('protectors.held.noManage')
    expect(protectorsHeld(demoProtectors({ revision: REVISIONS[1] }), true)).toBe('protectors.held.frozen')
    expect(protectorsHeld({ ...view, style: { ...view.style, status: 'ARCHIVED' } }, true)).toBe('protectors.held.archived')
    expect(protectorsHeld(demoProtectors({ rule: true }), true)).toBe('protectors.held.rule')
  })
})

describe('words', () => {
  it('reads sizes as people do', () => {
    expect(sizesText([], RANGE)).toEqual({ key: 'protectors.sizes.all' })
    expect(sizesText(['46', '48', '50', '52', '54'], RANGE)).toEqual({ key: 'protectors.sizes.run', params: { from: '46', to: '54' } })
    expect(sizesText(['50', '54'], RANGE)).toEqual({ key: 'protectors.sizes.some', params: { sizes: '50, 54' } })
  })

  it('says a finding from its code and figures; the pocket as a key of its own', () => {
    const bom = view.findings.find((finding) => finding.code === 'BOM_NOT_PLACED')!
    expect(findingWords(bom)).toMatchObject({ key: 'protectors.finding.BOM_NOT_PLACED', params: { item: 'DEMO-PRO-S2', sizes: '56, 58' }, pocket: null })
    expect(findingWords({ ...bom, params: { ...bom.params, all: 'yes' } }).key).toBe('protectors.finding.BOM_NOT_PLACED_ALL')
    expect(findingWords(view.findings[0]!)).toMatchObject({ key: 'protectors.finding.NOT_IN_BOM', pocket: 'ELBOW' })
  })

  it('says a refused write in its own words', () => {
    expect(placementProblem(new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path: 'body/sizes', message: 'x' }]))).toBe('protectors.problem.overlap')
    expect(placementProblem(new ApiError('conflict', 409, 'version_conflict', 'x'))).toBe('protectors.problem.moved')
    expect(placementProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/EDIT_BLOCKED', message: 'x' }]))).toBe('protectors.held.rule')
  })
})

describe('a cell checked before it goes', () => {
  it('a second protector in one pocket and size is refused before the write', () => {
    expect(cellPatch(back, 'pocket', 'ELBOW', view)).toEqual({ problem: 'protectors.problem.overlap' })
    expect(cellPatch(back, 'pocket', 'HIP', view)).toEqual({ patch: { pocket: 'HIP' } })
    expect(cellPatch(shoulder, 'sizes', ['58', '56'], view)).toEqual({ patch: { sizes: ['56', '58'] } })
    expect(cellPatch(shoulder, 'sizes', ['62'], view)).toEqual({ problem: 'protectors.problem.size' })
    expect(overlapWith(view.placements, { id: null, pocket: 'SHOULDER', sizes: ['56'] }, RANGE)).toBeNull()
    expect(overlapWith(view.placements, { id: null, pocket: 'SHOULDER', sizes: [] }, RANGE)?.seq).toBe(1)
  })

  it('a standard with its edition, level 1 or 2, an offered protector, a note of 500 at most', () => {
    expect(cellPatch(elbow, 'standard', ' EN 1621-1:2012 ', view)).toEqual({ patch: { standard: 'EN 1621-1:2012' } })
    expect(cellPatch(elbow, 'standard', '  ', view)).toEqual({ problem: 'protectors.problem.standard' })
    expect(cellPatch(elbow, 'level', '3', view)).toEqual({ problem: 'protectors.problem.level' })
    expect(cellPatch(elbow, 'protectorItemId', 'nope', view)).toEqual({ problem: 'protectors.problem.protector' })
    expect(cellPatch(elbow, 'positionNote', '   ', view)).toEqual({ patch: { positionNote: null } })
    expect(cellPatch(elbow, 'positionNote', 'x'.repeat(501), view)).toEqual({ problem: 'protectors.problem.note' })
  })

  it('shows the value typed while it saves, the stored one after a refusal', () => {
    expect(shownValue(elbow, 'level', { [markKey(elbow.id, 'level')]: { state: 'saving', value: '2' } })).toBe('2')
    expect(shownValue(elbow, 'level', { [markKey(elbow.id, 'level')]: { state: 'refused', value: '2', problem: 'x' } })).toBe('1')
    expect(shownValue(elbow, 'protectorItemId', {})).toBe(PROTECTOR.limb)
  })
})

describe('the placement dialog and the order', () => {
  it('a new placement takes the protector in the BOM and its own standard and level', () => {
    const draft = draftOf(null, view)
    expect(draft).toMatchObject({ protectorItemId: PROTECTOR.shoulder, standard: 'EN 1621-1:2012', level: '2' })
    const hip = withProtector({ ...draft, pocket: 'HIP' }, view.choices.find((choice) => choice.id === PROTECTOR.hip)!)
    expect(hip).toMatchObject({ protectorItemId: PROTECTOR.hip, level: '1' })
    expect(draftProblems({ ...hip, sizes: [] }, view, null, false)).toEqual({})
    expect(draftProblems({ ...draft, sizes: ['50'] }, view, null, true)).toEqual({ sizes: 'protectors.problem.overlap' })
    expect(draftProblems({ ...draft, sizes: [] }, view, null, true)).toEqual({ sizes: 'protectors.sizes.pickOne' })
    expect(draftPatch({ ...hip, positionNote: ' Fianco ' }, null, false)).toEqual({ pocket: 'HIP', protectorItemId: PROTECTOR.hip, standard: 'EN 1621-1:2012', level: '1', sizes: [], positionNote: 'Fianco' })
  })

  it('an open placement sends only what changed', () => {
    const draft = draftOf(elbow, view)
    expect(draftPatch(draft, elbow, false)).toEqual({})
    expect(draftPatch({ ...draft, level: '2' }, elbow, false)).toEqual({ level: '2' })
  })

})

// owb-pd-lm16 (look match A5, prototype prod.js prodSizesTab "Protectors"): one row per pocket with Level 2 │ Level 1 │ None.
describe('Protectors as the prototype draws them', () => {
  it('the section kit head says how many zones have a protector; None asks before it takes a placement out; no grid', () => {
    const view = readFileSync(new URL('./view/ProtectorsSection.tsx', import.meta.url), 'utf8')
    expect(view).toContain("t('protectors.zone.answer', { have: used.length, count: zones })")
    expect(view).toContain("actions?.onDialog?.({ kind: 'remove', ids: [row.id] })")
    expect(view).toContain("actions?.onCell?.(row, 'level', next)")
    expect(view).not.toContain('ListFrame')
  })
})

// owr-s4-6 (C7; prototype prod.js PROT_ZONES, walk 68): the KIND's zones (a jacket Shoulders, Elbows, Back), then any other placed pocket;
// chips Level 2 · Level 1 · None on a draft, a flag (None too) on a released revision.
describe('C7 — the zones of the kind', () => {
  const sizesTab = (protectors: ReturnType<typeof demoProtectors>, style = demoStyle(), locale: 'en' | 'it' = 'en') => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'sizes', style: { status: 'ready', value: style }, protectors: { ...NO_PROTECTORS, part: { status: 'ready', value: protectors } } }), locale)
    const from = html.indexOf('id="pd-sizes-protectors"')
    return html.slice(from, html.indexOf('</section>', from))
  }
  it('a jacket with nothing placed, on a draft: Shoulders, Elbows, Back with None pressed — no Chest, Hips or Knees', () => {
    const text = textOf(sizesTab(demoProtectors({ empty: true })))
    for (const zone of ['Shoulders', 'Elbows', 'Back']) expect(text, zone).toContain(zone)
    for (const gone of ['Chest', 'Hips', 'Knees']) expect(text, gone).not.toContain(gone)
    expect(text).toContain('0 of 3 zones have a protector.')
  })
  it('a released jacket: the three zones with a flag each — a placed level, or None', () => {
    const released = REVISIONS.find((revision) => revision.status === 'RELEASED')!
    const html = sizesTab(demoProtectors({ revision: released }))
    expect(textOf(html)).toContain('3 of 3 zones have a protector.')
    expect(html).not.toContain('aria-pressed')
    const empty = textOf(sizesTab(demoProtectors({ revision: released, empty: true })))
    expect(empty).toContain('0 of 3 zones have a protector.')
    expect(empty.match(/None/g)?.length).toBe(3)
  })
  it('a pocket outside the kind that holds a placement still shows (nothing hidden); in it the zone names are plural too', () => {
    const view = demoProtectors()
    const chest = { ...view.placements[0]!, id: 'chest-1', seq: 9, pocket: 'CHEST' as const, sizes: [] }
    const text = textOf(sizesTab({ ...view, placements: [...view.placements, chest] }))
    expect(text).toContain('Chest')
    expect(text).toContain('4 of 4 zones have a protector.')
    expect(textOf(sizesTab(demoProtectors({ empty: true }), demoStyle(), 'it'))).toContain('Spalle')
  })
  it('a kind with no zones (a vest) and nothing placed shows no Protectors section', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'sizes', style: { status: 'ready', value: { ...demoStyle(), productType: 'VEST' } }, protectors: { ...NO_PROTECTORS, part: { status: 'ready', value: demoProtectors({ empty: true }) } } }), 'en')
    expect(html).not.toContain('id="pd-sizes-protectors"')
  })
})

// owr-s4-14b (look SP-6; prototype prod.js:214-215 `.qo-prot` rows, v2.css:696 + :934 `.pmove .pchip`): a zone box is the zone's name only,
// no "+ Add placement" in the head (a zone's level chip places it; the name's window changes every field; `n` stays in the ⓘ), chips 32 px.
describe('owr-s4-14b — the zone boxes as the design', () => {
  const zonesOf = (protectors: ReturnType<typeof demoProtectors>) => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'sizes', style: { status: 'ready', value: demoStyle() }, protectors: { ...NO_PROTECTORS, part: { status: 'ready', value: protectors } } }), 'en')
    const from = html.indexOf('id="pd-sizes-protectors"')
    return html.slice(from, html.indexOf('</section>', from))
  }
  it('a zone box names the zone only — no "code · sizes" line under it', () => {
    const html = zonesOf(demoProtectors())
    const boxes = textOf(html.slice(html.indexOf('fw-ptc-zones')))
    for (const zone of ['Shoulders', 'Elbows', 'Back']) expect(boxes, zone).toContain(zone)
    for (const placed of PLACEMENTS) expect(boxes, placed.protector.code).not.toContain(placed.protector.code)
    const view = readFileSync(new URL('./view/ProtectorsSection.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('{row.protector.code} · {t(sizes.key, sizes.params)}')
  })
  it('no "+ Add placement" in the card head; the zone chips place, `n` still opens a new placement (kept: nothing is lost)', () => {
    expect(textOf(zonesOf(demoProtectors({ empty: true })))).not.toContain('Add placement')
    const view = readFileSync(new URL('./view/ProtectorsSection.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain("t('protectors.add')")
    expect(view).toContain("latest.current?.onDialog?.({ kind: 'placement', placementId: null })")
    expect(view).toContain('onClick={() => place(zone, next)}')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-prepacks']!['protectors.add'], locale).toBeUndefined()
  })
  it('the level chips are 32 px high (44 on a phone), 4 px apart', () => {
    const css = readFileSync(new URL('./protectors.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-ptc-zone .fw-pd-chips .nds-fchip { height: 32px;')
    expect(css).toContain('.fw-ptc-zone .fw-pd-chips { gap: var(--nds-space-4); }')
    expect(css).toMatch(/@media \(max-width: 719px\) \{\n {2}\.fw-ptc-zone \.fw-pd-chips \.nds-fchip \{ height: 44px; \}/)
  })
})
