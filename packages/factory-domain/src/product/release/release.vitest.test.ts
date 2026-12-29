import { describe, expect, it } from 'vitest'
import { CHANGE_ORDER_RELEASE_CODES, completenessOf, effectsOf, inReleaseScope, releasableAnyway, releaseChecksOf, releaseGate, type GateFacts, type GateItem } from './gate'
import { stopSaid } from './said'
import { inScope, orderedScope, scopeProblems, scopeWithout, scopeWords, sizeWords, waitingWords, WHOLE_SCOPE, widenProblems, type ScopeStyle } from './scope'
import { scopedCellsCheck } from './work-orders'

/** The release gate and the release scope (B-W2b-231; PRD-190, PRD-191, PRD-197, PRD-232), pure. Codes and ids are made up. */

const BLK = '00000000-0000-4000-8000-000000000001'
const RED = '00000000-0000-4000-8000-000000000002'
const OLD = '00000000-0000-4000-8000-000000000003'
const STYLE: ScopeStyle = {
  colourways: [
    { id: BLK, code: 'BLK', status: 'ACTIVE' },
    { id: RED, code: 'RED', status: 'ACTIVE' },
    { id: OLD, code: 'OLD', status: 'ARCHIVED' },
  ],
  sizes: ['48', '50', '52', '54', '56'],
}

const facts = (over: Partial<GateFacts> = {}): GateFacts => ({
  revision: { revision: 4, status: 'DRAFT' },
  styleStatus: 'ACTIVE',
  check: { blockers: [], warnings: [] },
  steps: [{ stepId: 's1', seq: 10, code: 'SEW', name: 'Sewing', operationId: 'o1', standardMinutes: '12.5', governed: false, library: { standardMinutes: '12.5', versionNumber: null }, waiting: null }],
  lines: [{ lineId: 'l1', seq: 10, itemId: 'i1', code: 'LEA-1', approval: 'APPROVED', customerSupplied: false, hasStandardCost: true }],
  label: { named: true, template: { id: 't1', code: 'LBL-1', revision: 1, status: 'ACTIVE' } },
  certificate: { required: true, notRequiredMessage: null, cells: [{ colourwayId: BLK, size: '50', label: 'BLK 50', status: 'COVERED', message: 'Covered.' }] },
  spec: { id: 'sp1', status: 'APPROVED' },
  attributes: { typeCode: 'PT-1', required: 1, missing: [] },
  changeOrders: { proposing: null, others: [] },
  scope: { asked: WHOLE_SCOPE, problems: [], words: 'every colourway and size', waiting: null, style: STYLE },
  drift: null,
  storedCompletenessPct: null,
  mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: ['Cowhide'] },
  ...over,
})

const stateOf = (items: readonly GateItem[], code: GateItem['code']) => items.find((item) => item.code === code)!.state

describe('the release scope (PRD-191)', () => {
  it('a label too narrow for the number of the garments is said before the version freezes it', () => {
    const noRoom = { en: 'The label LBL-1 v1 is too narrow (made up).', it: 'L’etichetta è troppo stretta (inventata).' }
    const gate = releaseGate(facts({ label: { named: true, template: { id: 't1', code: 'LBL-1', revision: 1, status: 'ACTIVE', noRoom } } }))
    expect(gate.warnings).toEqual([expect.objectContaining({ code: 'LABEL_NO_ROOM', message: expect.stringContaining('name a wider one first') })])
  })

  it('releases every cell when empty, else only its colourways and sizes, each list on its own', () => {
    expect(inScope(WHOLE_SCOPE, RED, '56')).toBe(true)
    expect(inScope({ colourwayIds: [BLK], sizes: [] }, BLK, '56')).toBe(true)
    expect(inScope({ colourwayIds: [BLK], sizes: [] }, RED, '50')).toBe(false)
    expect(inScope({ colourwayIds: [], sizes: ['50', '52'] }, RED, '52')).toBe(true)
    expect(inScope({ colourwayIds: [], sizes: ['50', '52'] }, RED, '54')).toBe(false)
  })

  it('says what it takes and what waits, in the range order', () => {
    expect(sizeWords(['54', '50', '52'], STYLE.sizes)).toBe('50–54')
    expect(sizeWords(['48', '52', '54', '56'], STYLE.sizes)).toBe('48, 52–56')
    expect(scopeWords({ colourwayIds: [RED, BLK], sizes: [] }, STYLE)).toBe('RED, BLK in every size')
    expect(scopeWords(orderedScope({ colourwayIds: [RED, BLK], sizes: ['52', '50'] }, STYLE), STYLE)).toBe('BLK, RED in 50, 52')
    expect(waitingWords({ colourwayIds: [BLK], sizes: ['50', '52'] }, STYLE)).toBe('RED and sizes 48, 54, 56')
    expect(waitingWords(WHOLE_SCOPE, STYLE)).toBeNull()
  })

  it('refuses in words what the database refuses, and what it cannot know: an archived colourway, a size off the range, nothing to make', () => {
    expect(scopeProblems({ colourwayIds: [BLK, BLK, OLD, '00000000-0000-4000-8000-000000000009'], sizes: ['50', '58', '50'] }, STYLE).map((problem) => [problem.code, problem.path])).toEqual([
      ['SCOPE_REPEATED', 'colourwayIds/1'],
      ['SCOPE_COLOURWAY_ARCHIVED', 'colourwayIds/2'],
      ['SCOPE_COLOURWAY_UNKNOWN', 'colourwayIds/3'],
      ['SCOPE_SIZE_OUTSIDE', 'sizes/1'],
      ['SCOPE_REPEATED', 'sizes/2'],
    ])
    expect(scopeProblems({ colourwayIds: [], sizes: [] }, { ...STYLE, sizes: [] }).map((problem) => problem.code)).toEqual(['SCOPE_EMPTY'])
    expect(scopeProblems({ colourwayIds: [BLK], sizes: ['50'] }, STYLE)).toEqual([])
  })

  it('a later release only widens, and adds something', () => {
    const released = { colourwayIds: [BLK], sizes: ['50', '52'] }
    expect(widenProblems(released, { colourwayIds: [BLK, RED], sizes: ['50', '52', '54'] }, STYLE, 4)).toEqual([])
    expect(widenProblems(released, { colourwayIds: [], sizes: [] }, STYLE, 4)).toEqual([])
    expect(widenProblems(released, { colourwayIds: [RED], sizes: ['50', '52'] }, STYLE, 4).map((problem) => problem.message)).toEqual([
      'Version 4 is released for BLK in 50, 52: a later release only adds colourways or sizes, so BLK stays released.',
    ])
    expect(widenProblems(WHOLE_SCOPE, { colourwayIds: [], sizes: ['50'] }, STYLE, 4).map((problem) => problem.code)).toEqual(['SCOPE_NARROWS'])
    expect(widenProblems(released, { colourwayIds: [BLK], sizes: ['52', '50'] }, STYLE, 4).map((problem) => problem.code)).toEqual(['SCOPE_NOT_WIDER'])
  })

  it('suggests the scope that leaves out the cells no certificate covers, keeping the most cells', () => {
    expect(scopeWithout(WHOLE_SCOPE, STYLE, [{ colourwayId: BLK, size: '56' }, { colourwayId: RED, size: '56' }])).toEqual({ colourwayIds: [], sizes: ['48', '50', '52', '54'] })
    expect(scopeWithout(WHOLE_SCOPE, STYLE, [{ colourwayId: RED, size: '48' }, { colourwayId: RED, size: '56' }])).toEqual({ colourwayIds: [], sizes: ['50', '52', '54'] })
    expect(scopeWithout(WHOLE_SCOPE, STYLE, [{ colourwayId: RED, size: '48' }, { colourwayId: RED, size: '52' }, { colourwayId: RED, size: '56' }])).toEqual({ colourwayIds: [BLK], sizes: [] })
    expect(scopeWithout(WHOLE_SCOPE, STYLE, [])).toBeNull()
  })

  it('the work-order release refuses a cell outside the released scope, in its CELLS check', () => {
    const ok = { code: 'CELLS' as const, state: 'OK' as const, message: '2 cell(s) to make.', problems: [] }
    const cells = [
      { id: 'c1', label: 'BLK 50', colourwayId: BLK, size: '50' },
      { id: 'c2', label: 'RED 54', colourwayId: RED, size: '54' },
    ]
    expect(scopedCellsCheck(ok, null, cells)).toBe(ok)
    const refused = scopedCellsCheck(ok, { revision: 4, scope: { colourwayIds: [BLK], sizes: [] }, words: 'BLK in every size' }, cells)
    expect(refused).toMatchObject({ state: 'BLOCKED', message: expect.stringContaining('RED 54 is not released yet: version 4 is released for BLK in every size only.') })
    expect(refused.problems.map((problem) => problem.path)).toEqual(['cells/c2/scope'])
  })
})

describe('the release gate (PRD-190) and its completeness score (PRD-232)', () => {
  it('passes a complete draft at 100 % with every item OK or not required', () => {
    const gate = releaseGate(facts())
    expect(gate).toMatchObject({ checked: true, releasable: true, heldBy: null, completenessPct: '100', blockers: [], warnings: [] })
    expect(gate.items.map((item) => item.code)).toEqual(['BOM', 'ROUTING', 'SMV', 'MATERIALS', 'PRICES', 'LABEL', 'CERTIFICATE', 'MEASUREMENTS', 'ATTRIBUTES', 'CHANGE_ORDERS', 'SCOPE', 'DRIFT'])
    expect(stateOf(gate.items, 'DRIFT')).toBe('NOT_REQUIRED')
  })

  it('warns, never blocks, what a person may release over; the score counts only what applies', () => {
    const gate = releaseGate(
      facts({
        steps: [{ stepId: 's1', seq: 10, code: 'SEW', name: 'Sewing', operationId: 'o1', standardMinutes: '12.5', governed: true, library: { standardMinutes: '13', versionNumber: 2 }, waiting: { number: 3, standardMinutes: '14' } }],
        lines: [{ lineId: 'l1', seq: 10, itemId: 'i1', code: 'LEA-1', approval: 'PENDING', customerSupplied: false, hasStandardCost: false }],
        label: { named: false, template: null },
        certificate: { required: true, notRequiredMessage: null, cells: [{ colourwayId: BLK, size: '56', label: 'BLK 56', status: 'NOT_COVERED', message: 'No certificate covers BLK 56.' }] },
        spec: null,
        attributes: { typeCode: 'PT-1', required: 2, missing: ['hsCode'] },
      }),
    )
    expect(gate.releasable).toBe(true)
    expect(gate.blockers).toEqual([])
    expect(['SMV', 'MATERIALS', 'PRICES', 'LABEL', 'CERTIFICATE', 'MEASUREMENTS', 'ATTRIBUTES'].map((code) => stateOf(gate.items, code as GateItem['code']))).toEqual(Array(7).fill('WARNING'))
    // 3 of 10 scored items OK (BOM, ROUTING, CHANGE_ORDERS).
    expect(gate.completenessPct).toBe('30')
    expect(gate.warnings.map((warning) => warning.code)).toEqual(['SMV_NOT_APPROVED', 'SMV_CHANGE_WAITING', 'MATERIAL_PENDING', 'MATERIAL_NO_STANDARD_COST', 'LABEL_MISSING', 'CELL_NOT_COVERED', 'SPEC_MISSING', 'ATTRIBUTE_MISSING'])
    expect(gate.warnings[0]!.message).toBe('Step 10 SEW (Sewing) takes 12.5 min here; the approved SMV of SEW is 13 min (version 2). Use the library value in Routing › Times, or keep it on purpose.')
  })

  it('blocks a BOM blocker, a change order not yet approved and a scope that cannot be made, held with the first reason', () => {
    const gate = releaseGate(
      facts({
        check: {
          blockers: [{ code: 'NO_SCAN_POINT', severity: 'BLOCKER', message: 'No step is scanned.', cell: { lineId: null, column: 'routing', size: null, colourwayId: null, alternateId: null, stepId: null } }],
          warnings: [{ code: 'PPE_MATERIAL_NOT_APPROVED', severity: 'WARNING', message: 'Line 10: PPE material pending.', cell: { lineId: 'l1', column: 'itemId', size: null, colourwayId: null, alternateId: null, stepId: null } }],
        },
        lines: [{ lineId: 'l1', seq: 10, itemId: 'i1', code: 'LEA-1', approval: 'PENDING', customerSupplied: true, hasStandardCost: false }],
        changeOrders: { proposing: { id: 'co1', number: 'ECO-1', status: 'SUBMITTED', toRevision: 4, refusal: { code: 'NOT_APPROVED', message: 'Change order ECO-1 is submitted: its version is released once the change order is approved.' } }, others: [] },
        scope: { asked: { colourwayIds: [OLD], sizes: [] }, problems: scopeProblems({ colourwayIds: [OLD], sizes: [] }, STYLE), words: 'OLD in every size', waiting: null, style: STYLE },
      }),
    )
    expect(gate.releasable).toBe(false)
    expect(gate.heldBy).toBe('No step is scanned.')
    expect(gate.blockers.map((blocker) => blocker.code)).toEqual(['NO_SCAN_POINT', 'CHANGE_ORDER_NOT_APPROVED', 'SCOPE_COLOURWAY_ARCHIVED'])
    expect([stateOf(gate.items, 'ROUTING'), stateOf(gate.items, 'MATERIALS'), stateOf(gate.items, 'PRICES'), stateOf(gate.items, 'CHANGE_ORDERS'), stateOf(gate.items, 'SCOPE')]).toEqual(['BLOCKED', 'WARNING', 'NOT_REQUIRED', 'BLOCKED', 'BLOCKED'])
    // The BOM check's PPE finding stays the MATERIALS finding for its line (no second one).
    expect(gate.items.find((item) => item.code === 'MATERIALS')!.findings.map((finding) => finding.code)).toEqual(['PPE_MATERIAL_NOT_APPROVED'])
  })

  it('a frozen revision shows its stored score, its scope and the coverage of the cells asked; it is not checked again', () => {
    const gate = releaseGate(facts({ revision: { revision: 4, status: 'RELEASED' }, check: null, storedCompletenessPct: '87.5' }))
    expect(gate).toMatchObject({ checked: false, releasable: false, completenessPct: '87.5' })
    expect(gate.items.map((item) => item.code)).toEqual(['SCOPE', 'CERTIFICATE'])
  })

  it('rounds the score half up to two decimals', () => {
    const items = (ok: number, of: number): GateItem[] =>
      Array.from({ length: of }, (_, index) => ({ code: 'BOM', state: index < ok ? 'OK' : 'WARNING', scored: true, fix: 'bom', message: '', findings: [] }) as GateItem)
    expect(completenessOf(items(2, 3))).toBe('66.67')
    expect(completenessOf(items(1, 3))).toBe('33.33')
    expect(completenessOf(items(7, 8))).toBe('87.5')
    expect(completenessOf(items(1, 6))).toBe('16.67')
    expect(completenessOf([])).toBeNull()
  })

  it('says what happens, in words', () => {
    expect(effectsOf(facts({ styleStatus: 'DRAFT' }))).toEqual(["Version 4 becomes the style's current version: every new work order uses it.", 'The style becomes active: it can be sold.'])
    expect(
      effectsOf(
        facts({
          drift: { previous: 3, workOrdersInProgress: 1, draftWorkOrders: 0, openQuotes: 2, openOrders: null },
          scope: { asked: { colourwayIds: [BLK], sizes: [] }, problems: [], words: 'BLK in every size', waiting: 'RED', style: STYLE },
        }),
      ),
    ).toEqual([
      'Version 4 becomes the one every new work order uses. Version 3 becomes obsolete.',
      '1 work order in progress keeps version 3.',
      '2 open quotes were costed from version 3 and keep their price.',
      'It is released for BLK in every size; RED wait for a later release of version 4.',
    ])
  })
})

// owr-s4-15b (look round 3 SP-7 / W80; design prod.js:35 prodGaps "No material is chosen", prod.js:173 a gap refuses the release): ONE rule
// for the band, the list, the Overview and Materials — the gate holds a protective product whose main material is not chosen.
describe('the leather check (owr-s4-15b)', () => {
  it('a protective draft with no main material: one BLOCKER of the BOM item (its Fix = the Materials tab), not releasable', () => {
    const gate = releaseGate(facts({ mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: [] } }))
    expect(gate.blockers.map((entry) => entry.code)).toEqual(['NO_LEATHER'])
    expect(gate.items.find((entry) => entry.code === 'BOM')).toMatchObject({ state: 'BLOCKED', fix: 'bom' })
    expect(gate.releasable).toBe(false)
    expect(gate.heldBy).toBe('No leather is chosen yet: the product cannot be released. Put its leather in the material list, or choose it in Materials › Main material.')
  })
  it('a leather chosen (its leathers, the main line or a leather line), or a product that is not protective: nothing to hold', () => {
    expect(releaseGate(facts()).blockers).toEqual([])
    expect(releaseGate(facts()).releasable).toBe(true)
    expect(releaseGate(facts({ mainMaterial: { productType: 'OTHER', ppeCategory: 'NOT_PPE', names: [] } })).blockers).toEqual([])
    // trousers made as PPE are protective too (the sheet's own test)
    expect(releaseGate(facts({ mainMaterial: { productType: 'TROUSERS', ppeCategory: 'CATEGORY_II', names: [] } })).blockers.map((entry) => entry.code)).toEqual(['NO_LEATHER'])
  })
  it('a frozen revision is not checked again', () => {
    const gate = releaseGate(facts({ revision: { revision: 4, status: 'RELEASED' }, check: null, mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: [] } }))
    expect(gate.blockers.map((entry) => entry.code)).not.toContain('NO_LEATHER')
  })
})

// owr-s4-f10 (finish walk W3, the lead 2026-12-03; design prod.js:35 prodGaps "No CE class is chosen"): a product made as PPE without
// its CE class is a thing before release — a BLOCKER (stricter than the type's required attributes, a warning), its Fix Compliance.
// owr-s4-ea (BLOCKS.md flow E): which release stops a person may pass with a reason, and the partial release's own cells (E5).
describe('Release as is: the stops that may be passed (owr-s4-ea)', () => {
  it('E1–E4 + the CE class may be passed; E6–E9 and the integrity stops never', () => {
    const checks = releaseChecksOf([
      { code: 'NO_LINES', message: 'a' },
      { code: 'NO_STEPS', message: 'b' },
      { code: 'MINUTES_NOT_POSITIVE', message: 'c' },
      { code: 'COLOUR_MISSING', message: 'd' },
      { code: 'COLOUR_MISSING', message: 'd2' },
      { code: 'NO_SCAN_POINT', message: 'e' },
      { code: 'NO_SIZE_RANGE', message: 'f' },
    ])
    expect(checks.map((check) => [check.code, check.overridable])).toEqual([['NO_LINES', true], ['NO_STEPS', true], ['MINUTES_NOT_POSITIVE', true], ['COLOUR_MISSING', true], ['NO_SCAN_POINT', false], ['NO_SIZE_RANGE', false]])
    expect(checks.find((check) => check.code === 'COLOUR_MISSING')?.words).toBe('d')
  })
  it('E5: a partial release checks only its cells (an empty side: all)', () => {
    const scope = { colourwayIds: ['blk'], sizes: ['50', '52'] }
    expect(inReleaseScope({ size: '54', colourwayId: null }, scope)).toBe(false)
    expect(inReleaseScope({ size: null, colourwayId: 'red' }, scope)).toBe(false)
    expect(inReleaseScope({ size: '52', colourwayId: 'blk' }, scope)).toBe(true)
    expect(inReleaseScope({ size: null, colourwayId: null }, scope)).toBe(true)
    expect(inReleaseScope({ size: '58', colourwayId: 'red' }, { colourwayIds: [], sizes: [] })).toBe(true)
  })
})

describe('the CE class check (owr-s4-f10)', () => {
  it('a PPE draft with no CE class: one BLOCKER of the attributes item, its Fix the Compliance tab, not releasable', () => {
    const gate = releaseGate(facts({ mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: ['Cowhide'], ppeClass: null } }))
    expect(gate.blockers.map((entry) => entry.code)).toEqual(['NO_CE_CLASS'])
    expect(gate.items.find((entry) => entry.code === 'ATTRIBUTES')).toMatchObject({ state: 'BLOCKED', fix: 'compliance' })
    expect(gate.releasable).toBe(false)
    expect(gate.heldBy).toBe('No CE class is chosen yet: the product cannot be released. Choose its class in Compliance.')
  })
  it('P\'s Rain over-jacket — no material and no CE class: two things before release', () => {
    const gate = releaseGate(facts({ mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: [], ppeClass: '  ' } }))
    expect(gate.blockers.map((entry) => entry.code).sort()).toEqual(['NO_CE_CLASS', 'NO_LEATHER'])
  })
  // The Owner (2026-12-04): everything in manufacturing may be overridden — "Release anyway" past NO_CE_CLASS only (here), with a reason.
  it('"Release anyway" is offered when every blocker may be overridden (NO_CE_CLASS); never with a hard one beside it', () => {
    const ce = releaseGate(facts({ mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: ['Cowhide'], ppeClass: null } }))
    expect(releasableAnyway(ce.blockers)).toBe(true)
    // owr-s4-ea (BLOCKS.md E4): no leather may be passed too now; a hard stop beside them is never passed
    const both = releaseGate(facts({ mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: [], ppeClass: null } }))
    expect(releasableAnyway(both.blockers)).toBe(true)
    expect(releasableAnyway([...both.blockers, { code: 'NO_SCAN_POINT' }])).toBe(false)
    expect(releasableAnyway([{ code: 'UNIT_NOT_CONVERTIBLE' }])).toBe(false)
    // owr-s4-eb (BLOCKS.md E10): the change order's two stops may be passed too ("Release now"; product.changes.override's).
    expect(releasableAnyway([{ code: 'CHANGE_ORDER_NOT_APPROVED' }, { code: 'CHANGE_ORDER_NOT_EFFECTIVE' }, { code: 'NO_CE_CLASS' }])).toBe(true)
    expect([...CHANGE_ORDER_RELEASE_CODES].sort()).toEqual(['CHANGE_ORDER_NOT_APPROVED', 'CHANGE_ORDER_NOT_EFFECTIVE'])
    expect(releasableAnyway([])).toBe(false)
  })
  it('nobody said yet if it protects its rider: that alone is asked, and nobody releases past it', () => {
    const gate = releaseGate(facts({ mainMaterial: { productType: 'OTHER', ppeCategory: null, names: [], ppeClass: null, protectionSaid: false } }))
    expect(gate.blockers.map((entry) => entry.code)).toEqual(['PROTECTION_NOT_SAID'])
    expect(gate.releasable).toBe(false)
    expect(releasableAnyway(gate.blockers)).toBe(false)
    expect(releaseChecksOf(gate.blockers)).toMatchObject([{ code: 'PROTECTION_NOT_SAID', overridable: false, said: { en: expect.stringContaining('Nobody said yet'), it: expect.any(String) } }])
  })
  it('a CE class chosen, a product that is not PPE, or a fact not read (a frozen revision): nothing to hold', () => {
    expect(releaseGate(facts({ mainMaterial: { productType: 'JACKET', ppeCategory: 'CATEGORY_II', names: ['Cowhide'], ppeClass: 'AA' } })).blockers).toEqual([])
    expect(releaseGate(facts({ mainMaterial: { productType: 'OTHER', ppeCategory: 'NOT_PPE', names: [], ppeClass: null } })).blockers).toEqual([])
    expect(releaseGate(facts()).blockers).toEqual([])
  })
})

describe('what stops a version, as a person says it', () => {
  it('a stop that names no single thing has a plain sentence in both languages; one about a material, a size or a step keeps its own', () => {
    const checks = releaseChecksOf([
      { code: 'NO_CE_CLASS', message: 'the server' },
      { code: 'MATERIAL_ARCHIVED', message: 'Line 2 names Made-up mesh, which is archived.' },
    ])
    expect(checks[0]).toEqual({ code: 'NO_CE_CLASS', words: 'the server', overridable: true, said: stopSaid('NO_CE_CLASS') })
    expect(checks[1]).toEqual({ code: 'MATERIAL_ARCHIVED', words: 'Line 2 names Made-up mesh, which is archived.', overridable: true })
    for (const code of ['NEEDS_CHANGE_ORDER', 'NO_CE_CLASS', 'NO_LINES', 'NO_STEPS', 'NO_LEATHER', 'NO_ACTIVE_COLOURWAY', 'CHANGE_ORDER_NOT_APPROVED', 'CHANGE_ORDER_NOT_EFFECTIVE']) {
      const said = stopSaid(code)!
      expect(said.en, code).not.toMatch(/style|revision|BOM|routing|PPE/i)
      expect(said.it.length, code).toBeGreaterThan(10)
    }
  })
})
