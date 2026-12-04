import { describe, expect, it } from 'vitest'
import type { ReleaseCheck } from './release'
import { certificateOverridden, checkPassable, releaseOverrideCodeOf, releaseOverrides } from './release-overrides'

// owr-ov-b1 (BLOCKS B11, B13, B14, B16; the override kit). Made-up facts: ids, labels and words are invented for the test.
const blocked = (code: ReleaseCheck['code'], ...problems: { path: string; message: string }[]): ReleaseCheck => ({ code, state: 'BLOCKED', message: `${code} holds.`, problems })
const ok = (code: ReleaseCheck['code']): ReleaseCheck => ({ code, state: 'OK', message: `${code} is ready.`, problems: [] })
const gap = { path: 'cells/c-1/bom/l-9', message: 'BLK 56: line 9 (Leather) has no quantity for size 56.' }
const size = { path: 'cells/c-2/size', message: 'BLK 60: the size is not in the style’s size range.' }
const scope = { path: 'cells/c-3/scope', message: 'RED 52: not released yet (revision 2 is released for BLK in 50–54 only).' }
const unit = { path: 'cells/c-4/mtm', message: 'BLK 52 (made to measure for Test Rider): SEED-T-01 has no measurement template.' }
const noCells = { path: 'checks/CELLS', message: 'The work order has no cells: add sizes from its order lines.' }

describe('which release stops a person may pass with a reason', () => {
  it('a BOM gap, a size out of range, a cell outside the released scope and a made-to-measure unit — by their paths only', () => {
    expect(releaseOverrideCodeOf('BOM', gap)).toBe('BOM_GAP')
    expect(releaseOverrideCodeOf('CELLS', size)).toBe('SIZE_RANGE')
    expect(releaseOverrideCodeOf('CELLS', scope)).toBe('RELEASE_SCOPE')
    expect(releaseOverrideCodeOf('CELLS', unit)).toBe('MEASUREMENTS')
    expect(releaseOverrideCodeOf('CELLS', { path: 'cells/c-4/measures' })).toBe('MEASUREMENTS')
    // the hard ones: no cells, no revision so no BOM, a certificate, a work centre, a material (its own reason)
    expect(releaseOverrideCodeOf('CELLS', noCells)).toBeNull()
    expect(releaseOverrideCodeOf('BOM', { path: 'checks/BOM' })).toBeNull()
    expect(releaseOverrideCodeOf('CERTIFICATE', { path: 'cells/c-1/certificate' })).toBeNull()
    // owr-ov-bmig (BLOCKS B12): a kind with no work centre, a routing with no step (or none for these cells) — NO_WORK_CENTRE.
    expect(releaseOverrideCodeOf('WORK_CENTRES', { path: 'checks/WORK_CENTRES/SEWING' })).toBe('NO_WORK_CENTRE')
    expect(releaseOverrideCodeOf('WORK_CENTRES', { path: 'checks/WORK_CENTRES/none' })).toBe('NO_WORK_CENTRE')
    expect(releaseOverrideCodeOf('WORK_CENTRES', { path: 'checks/WORK_CENTRES/steps/30' })).toBe('NO_WORK_CENTRE')
    // owr-ov-bmig (BLOCKS B4): a made-to-measure unit with no profile — MEASUREMENTS.
    expect(releaseOverrideCodeOf('CELLS', { path: 'cells/c-4/profile' })).toBe('MEASUREMENTS')
    expect(releaseOverrideCodeOf('MATERIAL', { path: 'materials/i-1' })).toBeNull()
    // owr-ov-b2 (BLOCKS B10): a revision that names no label may be passed; owr-ov-bmig: an ARCHIVED one too; no revision at all may not.
    expect(releaseOverrideCodeOf('LABEL_TEMPLATE', { path: 'checks/LABEL_TEMPLATE/none' })).toBe('NO_LABEL')
    expect(releaseOverrideCodeOf('LABEL_TEMPLATE', { path: 'checks/LABEL_TEMPLATE/archived' })).toBe('LABEL_ARCHIVED')
    expect(releaseOverrideCodeOf('LABEL_TEMPLATE', { path: 'checks/LABEL_TEMPLATE' })).toBeNull()
    // owr-ov-b3 (BLOCKS B9): a DRAFT revision may be released first — with product.bom.release only; no revision, or an obsolete one, never.
    expect(releaseOverrideCodeOf('REVISION', { path: 'checks/REVISION/draft' })).toBe('REVISION_DRAFT')
    expect(releaseOverrideCodeOf('REVISION', { path: 'checks/REVISION' })).toBeNull()
    expect(releaseOverrides({ checks: [blocked('REVISION', { path: 'checks/REVISION/draft', message: 'Revision 2 is DRAFT.' })] }, { scope: true, revision: false }).hard).toHaveLength(1)
    expect(releaseOverrides({ checks: [blocked('REVISION', { path: 'checks/REVISION/draft', message: 'Revision 2 is DRAFT.' })] }, { scope: true, revision: true }).warnings).toEqual([{ code: 'REVISION_DRAFT', words: 'Revision 2 is DRAFT.', overridable: true }])
  })

  it('sorts a checklist: one warning per code (its words together), every other blocked problem hard', () => {
    const answer = releaseOverrides({ checks: [ok('REVISION'), blocked('BOM', gap), blocked('CELLS', size, unit), blocked('CERTIFICATE', { path: 'cells/c-1/certificate', message: 'No valid certificate covers BLK 50.' })] }, { scope: false })
    expect(answer.warnings).toEqual([
      { code: 'BOM_GAP', words: gap.message, overridable: true },
      { code: 'SIZE_RANGE', words: size.message, overridable: true },
      { code: 'MEASUREMENTS', words: unit.message, overridable: true },
    ])
    expect(answer.hard.map((issue) => issue.path)).toEqual(['cells/c-1/certificate']) // owr-ov-bmig: a missing work centre is NO_WORK_CENTRE now
  })

  it('a cell outside the released scope is passed only with product.bom.release', () => {
    expect(releaseOverrides({ checks: [blocked('CELLS', scope)] }, { scope: false })).toEqual({ warnings: [], hard: [scope] })
    expect(releaseOverrides({ checks: [blocked('CELLS', scope)] }, { scope: true }).warnings.map((warning) => warning.code)).toEqual(['RELEASE_SCOPE'])
    expect(checkPassable(blocked('CELLS', scope, size), { scope: false })).toBe(false)
    expect(checkPassable(blocked('CELLS', scope, size), { scope: true })).toBe(true)
    expect(checkPassable(blocked('CELLS', noCells), { scope: true })).toBe(false)
    expect(checkPassable(ok('BOM'), { scope: true })).toBe(false)
  })
})

describe('B11: the compliance gate’s override in force passes W1’s certificate check', () => {
  const refused = blocked('CERTIFICATE', { path: 'cells/c-1/certificate', message: 'BLK 52: no certificate covers it today.' })
  it('OVERRIDDEN with its problems kept, its end and reason said; nothing without an override, nothing on another check', () => {
    const passed = certificateOverridden(refused, { until: new Date('2026-12-10T12:00:00.000Z'), reason: 'Test: the notified body signs on Monday' })
    expect(passed).toMatchObject({ code: 'CERTIFICATE', state: 'OVERRIDDEN', problems: refused.problems })
    expect(passed.message).toContain('until 2026-12-10 (Test: the notified body signs on Monday)')
    expect(passed.message).toContain('the final release and the shipment still need the certificate')
    expect(certificateOverridden(refused, null)).toBe(refused)
    expect(certificateOverridden(blocked('BOM', gap), { until: new Date(), reason: null })).toMatchObject({ state: 'BLOCKED' })
  })
})
