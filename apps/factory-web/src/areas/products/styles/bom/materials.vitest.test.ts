import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEMO_STYLE_ORDERS, demoBom, demoCost, GRAINS, recordModel, StyleDesign } from '../demo/fixtures'
import { openOrderRowsOf } from '../record/product-model' // owr-s5-f5a (row 9)
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import type { BomLine } from '../api'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { writeProblem } from '../problems'
import { abilitiesOf } from '../model'
import { BOM_REFUSALS, bomRefusalOf, ceMarkShown, ceMarksOf, ceRecheckOf, chosenLeatherNamesOf, costsOf, costWriteOf, customerPicksOf, customerSent, isCertifiedPart, leatherChipsHeld, leatherChipsOf, leatherPick, leatherPress, leathersWord, lineFactsOf, longestWaits, mainLineIdOf, mainOf, needOf, onePieceWrite, onlyMaterial, orderNeedOf, piecesOf, productLeathersOf, restsOnCertificate, sizesFrom, stepOf, stepWrite, topLineOf, typedMaterial, typedSizesOf, unitsFor, waitWriteOf, wasteWrite } from './materials-model'

/**
 * owb-pd5 steps 5.1 + 5.2 (design § 5zc "Materials"; prototype mat.js needQ, openNeed, lineCost) — the Materials tab's rules (written,
 * not run: Owner rule, checks at the end).
 */

const bom = demoBom()
const lineOf = (code: string): BomLine => bom.lines.find((line) => line.item.code === code)!
/** A line with pd3's facts (wait, main) as the API will send them. */
const withPd3 = (line: BomLine, extra: { leadTimeDays?: number | null; isMain?: boolean }): BomLine => ({ ...line, ...extra }) as BomLine

describe('step 5.1 — what an order needs: quantity for one piece × (1 + waste) × pieces', () => {
  it('a line of one quantity: 2.5 × 1.10 × 4 = 11', () => {
    const line = { qty: '2.5', wastagePct: '10', sizeDependent: false, bySize: [] }
    expect(needOf(line, null, 4)).toBe('11')
    expect(needOf(line, null, 0)).toBe('0')
  })
  it('a size-dependent line takes the size\'s own quantity; a size without one is unknown, never 0', () => {
    const line = { qty: '1', wastagePct: '20', sizeDependent: true, bySize: [{ size: '50', qty: '1.5', gross: null, base: null }, { size: '52', qty: null, gross: null, base: null }] }
    expect(needOf(line, '50', 10)).toBe('18')
    expect(needOf(line, '52', 10)).toBeNull()
  })
  it('every material of an order, the customer\'s lines said as theirs; pieces typed are a whole number from 1 to 100 000', () => {
    const facts = lineFactsOf(bom, null, null)
    const rows = orderNeedOf(bom, facts, bom.style.baseSize, 3)
    expect(rows).toHaveLength(bom.lines.length)
    expect(rows.find((row) => row.code === 'PROT-SPAL-L2')?.need).toBe('6')
    expect(piecesOf('12')).toBe(12)
    expect(piecesOf('0')).toBeNull()
    expect(piecesOf('2.5')).toBeNull()
    expect(piecesOf('100001')).toBeNull()
  })
})

describe('step 5.1 — no cost without the cost grain', () => {
  it('without the cost grain no amount is read at all; with it, one piece and each line at the sheet\'s default cell', () => {
    const sheet = demoCost()
    expect(costsOf(sheet, GRAINS.production)).toBeNull()
    expect(costsOf(sheet, GRAINS.sales)).toBeNull()
    expect(costsOf(null, GRAINS.owner)).toBeNull()
    const owner = costsOf(sheet, GRAINS.owner)
    expect(owner?.currency).toBe(sheet.currency)
    expect(Object.keys(owner?.byLine ?? {}).length).toBeGreaterThan(0)
    const facts = lineFactsOf(bom, null, null)
    expect(topLineOf(facts, null).cost).toBeNull()
    expect(JSON.stringify(topLineOf(facts, null))).not.toMatch(/€/)
  })
})

describe('step 5.1 — more for each size up never overwrites a typed size', () => {
  it('every size with its own quantity except the base is kept by the fill (DS SizeFill `overrides`)', () => {
    const line = { sizes: [{ size: '46', qty: '1' }, { size: '48', qty: '1.1' }, { size: '50', qty: '1.2' }] }
    expect(typedSizesOf(line, '48')).toEqual(['46', '50'])
    expect(typedSizesOf({ sizes: [] }, '48')).toEqual([])
    const dialogs = readFileSync(new URL('./depth/view/DepthDialogs.tsx', import.meta.url), 'utf8')
    expect(dialogs).toContain('overrides={typedSizesOf(line, bom.style.baseSize)}')
  })
  it('the step to the next size up of a size-dependent line; none for a line of one quantity', () => {
    const sized = { sizeDependent: true, bySize: [{ size: '50', qty: '1.5', gross: null, base: null }, { size: '52', qty: '1.62', gross: null, base: null }] }
    expect(stepOf(sized, ['50', '52'], '50')).toBe('0.12')
    expect(stepOf({ ...sized, sizeDependent: false }, ['50', '52'], '50')).toBeNull()
    expect(stepOf(sized, ['50', '52'], '52')).toBeNull()
  })
})

describe('step 5.1 — main material, waits and what the customer sends', () => {
  it('the main material (pd3 isMain); the longest waits first, the customer\'s lines left out of them', () => {
    const lines = bom.lines.map((line) => (line.item.code === lineOf('PROT-SPAL-L2').item.code ? withPd3(line, { leadTimeDays: 42 }) : line.item.kind === 'LEATHER' ? withPd3(line, { leadTimeDays: 30, isMain: true }) : withPd3(line, { leadTimeDays: 5 })))
    const facts = lineFactsOf({ lines }, null, null)
    expect(mainOf(facts)?.kind).toBe('LEATHER')
    expect(longestWaits(facts).map((fact) => fact.wait)).toEqual([42, 30, 5])
    expect(topLineOf(facts, null).longestWait).toBe(42)
    expect(customerSent(facts)).toEqual([])
  })
  it('an API before pd3: no wait ("—", never 0 days) and no main material', () => {
    const facts = lineFactsOf(bom, null, null)
    expect(facts.every((fact) => fact.wait === null && !fact.main)).toBe(true)
    expect(longestWaits(facts)).toEqual([])
  })
})

describe('owb-pd8b — the BOM\'s own refusals (pd3 as landed) in the Materials tab\'s words', () => {
  it('reads MAIN_REQUIRED / SAME_MATERIAL from the refused paths; anything else is none', () => {
    expect(bomRefusalOf(['refusal/MAIN_REQUIRED'])).toBe('MAIN_REQUIRED')
    expect(bomRefusalOf(['body/qty', 'refusal/SAME_MATERIAL'])).toBe('SAME_MATERIAL')
    expect(bomRefusalOf(['refusal/OTHER', 'version'])).toBeNull()
    expect(bomRefusalOf(undefined)).toBeNull()
  })

  it('a BOM rule is no moved record: the studio\'s notice points to the tab, nothing is read again', () => {
    expect(writeProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/MAIN_REQUIRED' }]))).toEqual({ key: 'problem.write.bomRule', reload: false, paths: ['refusal/MAIN_REQUIRED'] })
    expect(writeProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/SAME_MATERIAL' }]))).toMatchObject({ key: 'problem.write.bomRule', reload: false })
  })

  it('the words exist in both languages; the tab draws them, the line action sends a real `isMain`', () => {
    for (const locale of LOCALES) {
      const mat = (CATALOGUE[locale]['products-bom-depth'] ?? {}) as Record<string, unknown>
      const products = (CATALOGUE[locale]['products'] ?? {}) as Record<string, unknown>
      for (const code of BOM_REFUSALS) expect(`mat.refusal.${code}` in mat || JSON.stringify(mat).includes(`"${code}"`), `${locale} ${code}`).toBe(true)
      expect('problem.write.bomRule' in products || JSON.stringify(products).includes('"bomRule"'), locale).toBe(true)
    }
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('const bomRefused = bomRefusalOf(model.refused)')
    expect(tab).toContain('td(`mat.refusal.${bomRefused}`)')
    // owb-pd-lm15: the line in depth marks it; a leather chip of Main material marks the line that has it.
    expect(readFileSync(new URL('./depth/view/DepthDialogs.tsx', import.meta.url), 'utf8')).toContain('recordActions?.onEditLine?.(lineId, { isMain: true })')
    // owr-s4-17 (moved pin): since owr-s4-6 (#2337; prototype mat.js:49) a leather press plans `{ kind: 'bom', pick }` — the pick marks the line
    expect(tab).toContain('actions?.onEditLine?.(plan.pick.lineId, { isMain: true })')
  })
})

// owr-s5-f5a (PRODUCTS row 9; prototype mat.js:59-60): under the material needs, up to four of the open orders the card counts, each Where
// it is used's ONE row (picture, number · subject, life · pieces) with its door to the order's Lines.
describe('owr-s5-f5a row 9 — Open orders need: up to four order rows', () => {
  it('one row per open order (its lines summed), in the read\'s order, the first four; no door without the right to open orders', () => {
    const rows = openOrderRowsOf(DEMO_STYLE_ORDERS.lines, '/w/DEMO', true)
    expect(rows.map((row) => [row.number, row.pieces, row.life])).toEqual([
      ['SO-2026-0141', 30, 'IN_PRODUCTION'],
      ['SO-2026-0152', 1, 'CONFIRMED'],
      ['SO-2026-0158', 1, 'SENT'],
    ])
    expect(rows[0]!.href).toBe(`/w/DEMO/sales/orders/${DEMO_STYLE_ORDERS.lines[0]!.orderId}?tab=lines`)
    const many = Array.from({ length: 6 }, (_, index) => ({ ...DEMO_STYLE_ORDERS.lines[0]!, orderId: `00000000-0000-4000-8000-00000000000${index}`, orderNumber: `SO-T-${index}`, lineId: `00000000-0000-4000-8000-00000000010${index}` }))
    expect(openOrderRowsOf(many, '/w/DEMO', true)).toHaveLength(4)
    expect(openOrderRowsOf(many, '/w/DEMO', false).every((row) => row.href === null)).toBe(true)
  })
  it('the card draws them under the needs, as links to the order\'s Lines; the designer (no orders read) gets no card', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'bom' }), 'en')
    const card = /<section id="pd-mat-open"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
    expect(textOf(card)).toContain('SO-2026-0141 · Brand Alpha')
    expect(textOf(card)).toContain('30 pieces')
    expect(card).toMatch(/href="\/w\/DEMO\/sales\/orders\/[^"?]+\?tab=lines"/)
    expect(card.indexOf('fw-pd-kv')).toBeLessThan(card.indexOf('fw-pd-rows'))
    expect(renderView(StyleDesign, recordModel('designer', { tab: 'bom' }), 'en')).not.toContain('pd-mat-open')
  })
})

describe('step 5.2 — CE: check the certificate again', () => {
  const protector = lineOf('PROT-SPAL-L2')
  it('a protection line taken out against the released revision shows the note', () => {
    const draft = { lines: bom.lines.filter((line) => line.id !== protector.id) }
    const check = ceRecheckOf(draft, lineFactsOf(draft, null, null), bom)
    expect(check?.takenOut.map((line) => line.code)).toContain('PROT-SPAL-L2')
  })
  it('a protection line now sent by the customer shows the note', () => {
    const facts = lineFactsOf(bom, null, null).map((fact) => (fact.id === protector.id ? { ...fact, sentBy: 'Brand Alpha' } : fact))
    const check = ceRecheckOf(bom, facts, bom)
    // owr-s5-f5 (pin moved; row 8): each mark carries its key — what "It is checked" sends.
    expect(check?.customerSends).toEqual([{ key: `cust:${protector.id}`, code: 'PROT-SPAL-L2', name: protector.item.name, sentBy: 'Brand Alpha' }])
    expect(check?.takenOut).toEqual([])
  })
  it('nothing changed on a CE part: no note; a lining the customer sends is no CE part', () => {
    expect(ceRecheckOf(bom, lineFactsOf(bom, null, null), bom)).toBeNull()
    const lining = bom.lines.find((line) => line.item.kind === 'LINING')
    if (lining) {
      const facts = lineFactsOf(bom, null, null).map((fact) => (fact.id === lining.id ? { ...fact, sentBy: 'Brand Alpha' } : fact))
      expect(ceRecheckOf(bom, facts, bom)).toBeNull()
    }
    // owr-buildc-ce (pin moved): the warning's broad rule is restsOnCertificate (it was isCeLine; the same rule, renamed)
    expect(restsOnCertificate({ item: { kind: 'LABEL', code: 'ETI-CE', name: 'CE label' } }, null)).toBe(true)
    expect(restsOnCertificate({ item: { kind: 'LABEL', code: 'ETI-CURA', name: 'Care label' } }, null)).toBe(false)
    expect(restsOnCertificate({ item: { kind: 'TEXTILE', code: 'X', name: 'X' } }, 'PROTECTION')).toBe(true)
  })
})

describe('owr-buildc-ce — the "CE part" MARK is certificate coverage; the CE re-check WARNING keeps the broad rule', () => {
  const covered = (line: BomLine, certifiedPart: boolean): BomLine => ({ ...line, certifiedPart })
  const protector = covered(lineOf('PROT-SPAL-L2'), false)
  const lining = covered(lineOf('FOD-MESH'), true)

  it('the mark: only the server\'s certifiedPart — a covered material that is not a protector gets it, an uncovered protector does not', () => {
    expect(isCertifiedPart(lining)).toBe(true)
    expect(lining.item.kind).toBe('LINING')
    expect(restsOnCertificate(lining, 'LINING')).toBe(false)
    expect(isCertifiedPart(protector)).toBe(false)
    expect(isCertifiedPart({})).toBe(false)
    expect(isCertifiedPart({ certifiedPart: undefined })).toBe(false)
  })

  it('REQUIRED: an uncovered protector (certifiedPart false, kind PROTECTOR) still makes the re-check warn — taken out, and sent by the customer', () => {
    const released = { lines: bom.lines.map((line) => (line.id === protector.id ? protector : line)) }
    const draft = { lines: released.lines.filter((line) => line.id !== protector.id) }
    expect(ceRecheckOf(draft, lineFactsOf(draft, null, null), released)?.takenOut.map((line) => line.code)).toEqual(['PROT-SPAL-L2'])
    const facts = lineFactsOf(released, null, null).map((fact) => (fact.id === protector.id ? { ...fact, sentBy: 'Brand Alpha' } : fact))
    expect(ceRecheckOf(released, facts, released)?.customerSends.map((line) => line.code)).toEqual(['PROT-SPAL-L2'])
    // a CE label no certificate covers warns as well
    const label: BomLine = { ...covered(lineOf('ETI-CURA'), false), id: '0190f0e2-4444-7000-8000-000000000999', item: { ...lineOf('ETI-CURA').item, id: '0190f0e2-4400-7000-8000-000000000999', code: 'ETI-CE', name: 'Etichetta CE (demo)' } }
    const withLabel = { lines: [...released.lines, label] }
    expect(ceRecheckOf(released, lineFactsOf(released, null, null), withLabel)?.takenOut.map((line) => line.code)).toEqual(['ETI-CE'])
  })

  it('the Materials table draws its chip from the mark; the warning\'s users read the broad rule, no one reads an old isCeLine', () => {
    const table = readFileSync(new URL('./view/MaterialTable.tsx', import.meta.url), 'utf8')
    expect(table).toContain('const ce = isCertifiedPart(line)')
    expect(table).not.toContain('restsOnCertificate')
    const model = readFileSync(new URL('./materials-model.ts', import.meta.url), 'utf8')
    expect(model).not.toMatch(/\bisCeLine\b/)
    expect(model.match(/restsOnCertificate\(line, /g)?.length).toBe(2)
    // the demo BOM: the two certified protectors carry the mark, the rest does not
    expect(bom.lines.filter(isCertifiedPart).map((line) => line.item.code)).toEqual(['PROT-SPAL-L2', 'PROT-GOM-L2'])
  })
})

// owr-s5-f5 (PRODUCTS row 8; prototype mat.js:47-48 + :75 `prodCeOk`): the flag IN the answer line, and the owner's "It is checked".
describe('owr-s5-f5 row 8 — the CE flag in the answer line and "It is checked"', () => {
  const protector = lineOf('PROT-SPAL-L2')
  const draft = { ...bom, lines: bom.lines.filter((line) => line.id !== protector.id) }
  const out = `out:${protector.item.id}`
  const withFlag = (role: 'owner' | 'production', ceChecked: string[] | null = null) =>
    renderView(StyleDesign, recordModel(role, { tab: 'bom', bom: { status: 'ready', value: { ...draft, ceChecked } }, releasedBom: { status: 'ready', value: bom } }), 'en')

  it('a mark shows the flag until it is checked; a new mark shows it again; nothing to check shows none', () => {
    const check = ceRecheckOf(draft, lineFactsOf(draft, null, null), bom)!
    expect(ceMarksOf(check)).toEqual([out])
    expect(ceMarkShown(check, null)).toBe(true)
    expect(ceMarkShown(check, [out])).toBe(false)
    const facts = lineFactsOf(draft, null, null).map((fact, index) => (index === 0 ? { ...fact, sentBy: 'Brand Alpha' } : fact))
    const twice = ceRecheckOf(draft, facts, bom)
    // the first line is a leather (no CE part): still only the protector's mark
    expect(ceMarkShown(twice, [out])).toBe(false)
    const more = { takenOut: [...check.takenOut, { key: 'out:00000000-0000-4000-8000-0000000000aa', code: 'ETI-CE', name: 'CE label' }], customerSends: [] }
    expect(ceMarkShown(more, [out])).toBe(true)
    expect(ceMarkShown(null, null)).toBe(false)
  })

  it('the answer line turns yellow and ends with the flag; the owner gets "It is checked", production does not; no section of its own', () => {
    const owner = withFlag('owner')
    expect(owner).toContain('fw-sec-ans fw-sec-tone-yellow')
    expect(owner).toContain('CE: check the certificate again')
    expect(owner).toContain('It is checked')
    expect(owner).not.toContain('pd-mat-ce')
    expect(owner).not.toContain('Tell Compliance')
    const production = withFlag('production')
    expect(production).toContain('CE: check the certificate again')
    expect(production).not.toContain('It is checked')
  })

  it('once the mark is checked (the BOM\'s ceChecked) the line is blue again and says nothing of the CE certificate', () => {
    const checked = withFlag('owner', [out])
    expect(checked).not.toContain('fw-sec-ans fw-sec-tone-yellow')
    expect(checked).toContain('fw-sec-ans fw-sec-tone-blue')
    expect(checked).not.toContain('CE: check the certificate again')
    expect(checked).not.toContain('It is checked')
  })

  it('"It is checked" sends the marks through the container to POST …/ce-checked (compliance.certificates.manage)', () => {
    expect(abilitiesOf(['compliance.certificates.manage']).ceCheck).toBe(true)
    expect(abilitiesOf(['product.bom.manage']).ceCheck).toBe(false)
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('void onChecked(ceMarks)')
    const container = readFileSync(new URL('../record/StyleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain('await markCeChecked(api, styleId, revisionId, marks)')
    const api = readFileSync(new URL('../api.ts', import.meta.url), 'utf8')
    expect(api).toContain('`${revisionPath(styleId, revisionId)}/ce-checked`')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-bom-depth']!['mat.ce.checked'], locale).toBeTruthy()
    expect(CATALOGUE.it['products-bom-depth']!['mat.ce.checked']).toBe('È controllato')
  })
})

// owb-pd-lm7 (look match A6, prototype prodMaterialsTab): the list's face and its ONE lock line.
describe('the Materials tab as the prototype draws it', () => {
  it('the material list shows Material · For one piece · Waste % · Each size up · Who brings it · Wait · Cost, in that order', () => {
    // owb-pd-lm15: ONE plain table (MaterialTable), its heads in the prototype's order.
    const table = readFileSync(new URL('./view/MaterialTable.tsx', import.meta.url), 'utf8')
    const heads = ["tp('bom.col.material')", "t('mat.list.col.qty')", "t('mat.list.col.waste')", "t('mat.list.col.step')", "t('mat.list.col.who')", "t('mat.list.col.wait')", "t('mat.list.col.cost')", "t('mat.list.col.out')"].map((head) => table.indexOf(head))
    expect(heads.every((at) => at > 0)).toBe(true)
    expect([...heads].sort((a, b) => a - b)).toEqual(heads)
    for (const locale of LOCALES) {
      const mat = (CATALOGUE[locale]['products-bom-depth'] ?? {}) as Record<string, unknown>
      const nested = ((mat.mat as { list?: { col?: Record<string, string> } } | undefined)?.list?.col ?? {}) as Record<string, string>
      for (const column of ['qty', 'waste', 'step', 'who', 'wait', 'cost', 'out']) expect(`mat.list.col.${column}` in mat || column in nested, `${locale} ${column}`).toBe(true)
    }
  })
  it('a released revision says it in one quiet line (no banner), with the way to the draft or the next revision', () => {
    // owr-s4-14b (look SP-8; prototype prod.js:73 matLock): moved — who types a cost reads "… A cost can change at any time." without the
    // start sentence; everyone else the plain material line with it.
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain("<LockLine style={style} model={model} actions={actions} words={costOpen ? 'mat.lockCost' : 'mat.lock'} start={!costOpen} />")
    const record = readFileSync(new URL('../record/view/StyleRecordView.tsx', import.meta.url), 'utf8')
    expect(record).not.toMatch(/frozenTab = \(tab === 'bom'/)
  })
})

// owb-pd-lm15 (look match A6, prototype mat.js prodBom / prodBomAdd / "Main material"): the fields typed in the list, the add row, the leather chips.
describe('the fields typed in the material list', () => {
  const sizes = ['48', '50', '52', '54']
  const one = { qty: '2', wastagePct: '5', sizeDependent: false, bySize: [] }
  const sized = { qty: '1', wastagePct: '5', sizeDependent: true, bySize: sizes.map((size, index) => ({ size, qty: String(1.8 + index * 0.1), gross: null, base: null })) }
  it('every size from the base and the step; a size of 0 or less refuses it by name', () => {
    expect(sizesFrom(sizes, '52', 2, 0.5)).toEqual({ sizes: [{ size: '48', qty: '1' }, { size: '50', qty: '1.5' }, { size: '52', qty: '2' }, { size: '54', qty: '2.5' }] })
    expect(sizesFrom(sizes, '52', 1, 0.5)).toEqual({ refused: '48' })
  })
  it('For one piece: one quantity, or the base size\'s with the step kept; a wrong number is said, never turned into another', () => {
    expect(onePieceWrite(one, sizes, '52', '2,5')).toEqual({ input: { qty: '2.5' } })
    expect(onePieceWrite(one, sizes, '52', '2')).toBeNull()
    expect(onePieceWrite(one, sizes, '52', '0')).toMatchObject({ problem: 'mat.list.problem.qty' })
    expect(onePieceWrite(one, sizes, '52', 'abc')).toMatchObject({ problem: 'mat.list.problem.qty' })
    expect(onePieceWrite(sized, sizes, '52', '3')).toEqual({ sizes: [{ size: '48', qty: '2.8' }, { size: '50', qty: '2.9' }, { size: '52', qty: '3' }, { size: '54', qty: '3.1' }] })
    expect(onePieceWrite(sized, sizes, null, '3')).toMatchObject({ problem: 'mat.list.problem.noBase' })
  })
  it('Each size up: every size from the base; 0 makes the line one quantity again; a line of one quantity becomes size-dependent', () => {
    expect(stepWrite(one, sizes, '52', '0.25')).toEqual({ input: { sizeDependent: true, sizes: [{ size: '48', qty: '1.5' }, { size: '50', qty: '1.75' }, { size: '52', qty: '2' }, { size: '54', qty: '2.25' }] } })
    expect(stepWrite(one, sizes, '52', '0')).toBeNull()
    expect(stepWrite(sized, sizes, '52', '0')).toEqual({ input: { sizeDependent: false, qty: '2' } })
    expect(stepWrite(sized, sizes, '52', '0.2')).toEqual({ sizes: [{ size: '48', qty: '1.6' }, { size: '50', qty: '1.8' }, { size: '52', qty: '2' }, { size: '54', qty: '2.2' }] })
    expect(stepWrite(one, sizes, '52', '1')).toEqual({ problem: 'mat.list.problem.belowZero', params: { size: '48' } })
    expect(stepWrite({ ...sized, bySize: [] }, sizes, '52', '1')).toMatchObject({ problem: 'mat.list.problem.qtyFirst' })
  })
  it('Waste %: from 0 to 60', () => {
    expect(wasteWrite(one, '12')).toEqual({ input: { wastagePct: '12' } })
    expect(wasteWrite(one, '5')).toBeNull()
    expect(wasteWrite(one, '61')).toMatchObject({ problem: 'mat.list.problem.waste' })
  })
  it('Add a material: the name typed names a found material by "CODE · Name", its code or its name; its units are the material\'s', () => {
    const found = [{ id: 'a', code: 'LEA-1', name: 'Cowhide' }, { id: 'b', code: 'ZIP-1', name: 'Zip' }]
    expect(typedMaterial('LEA-1 · Cowhide', found)?.id).toBe('a')
    expect(typedMaterial('zip-1', found)?.id).toBe('b')
    expect(typedMaterial('cowhide', found)?.id).toBe('a')
    // Half a name that only one material has is enough to take it; half a name of two is not.
    expect(onlyMaterial('cow', found)?.id).toBe('a')
    expect(onlyMaterial('-1', found)).toBeNull()
    expect(onlyMaterial('c', found)).toBeNull()
    expect(typedMaterial('Reflective tape', found)).toBeNull()
    expect(typedMaterial('Zip', null)).toBeNull()
    expect(unitsFor({ baseUom: 'M', consumptionUom: 'M', purchaseUom: 'M' })[0]).toBe('M')
  })
  it('a leather chip: the main line has it (nothing), a line has it (marked main), a main leather line (takes it), else a new line', () => {
    const item = (id: string, kind: string) => ({ id, code: id, name: id, kind, status: 'ACTIVE', baseUom: 'M2' }) as unknown as BomLine['item']
    const lines = [
      { id: 'l1', isMain: true, item: item('cow', 'LEATHER') },
      { id: 'l2', isMain: false, item: item('kang', 'LEATHER') },
    ]
    expect(leatherPick(lines, 'cow')).toEqual({ kind: 'none' })
    expect(leatherPick(lines, 'kang')).toEqual({ kind: 'mark', lineId: 'l2' })
    expect(leatherPick(lines, 'goat')).toEqual({ kind: 'swap', lineId: 'l1' })
    expect(leatherPick([{ id: 'l3', isMain: true, item: item('jersey', 'TEXTILE') }], 'goat')).toEqual({ kind: 'add' })
    expect(leatherPick([], 'goat')).toEqual({ kind: 'add' })
  })
})

// owr-s4-6 (C9; prototype mat.js:40, 49, walk 65 / 80): the product's leathers — several pressed, a press adds or takes one out (ONE
// PUT of the whole set), the main line's leather stays; no main leather line yet: today's BOM pick; the main row says the customer's pick.
describe('C9 — the leathers this product can be made in', () => {
  const item = (id: string, kind: string) => ({ id, code: id, name: id, kind, status: 'ACTIVE', baseUom: 'M2' }) as unknown as BomLine['item']
  const lines = [
    { id: 'l1', isMain: true, item: item('cow', 'LEATHER') },
    { id: 'l2', isMain: false, item: item('zip', 'TRIM') },
  ]
  const row = (itemId: string, name: string, main = false) => ({ valueId: `v-${itemId}`, itemId, code: itemId, name, nameI18n: null, main })
  const view = {
    leathers: [row('cow', 'Cowhide', true), row('kang', 'Kangaroo')],
    choices: [
      { itemId: 'cow', code: 'cow', name: 'Cowhide', nameI18n: null },
      { itemId: 'kang', code: 'kang', name: 'Kangaroo', nameI18n: null },
      { itemId: 'goat', code: 'goat', name: 'Goat', nameI18n: null },
    ],
  }
  it('pressed = the product\'s leathers, the main line\'s always among them; the chips = the library\'s, then any leather it no longer offers', () => {
    expect(productLeathersOf(view, lines)).toEqual(['cow', 'kang'])
    expect(productLeathersOf({ leathers: [] }, lines)).toEqual(['cow'])
    expect(leatherChipsOf(view).map((chip) => chip.itemId)).toEqual(['cow', 'kang', 'goat'])
    expect(leatherChipsOf({ ...view, choices: view.choices.slice(2) }).map((chip) => chip.itemId)).toEqual(['goat', 'cow', 'kang'])
  })
  it('a press: adds one, takes a pressed one out, the main leather stays; no main leather line → the BOM pick of today', () => {
    expect(leatherPress(view, lines, 'goat')).toEqual({ kind: 'set', itemIds: ['cow', 'kang', 'goat'] })
    expect(leatherPress(view, lines, 'kang')).toEqual({ kind: 'set', itemIds: ['cow'] })
    expect(leatherPress(view, lines, 'cow')).toEqual({ kind: 'mainStays' })
    expect(leatherPress({ leathers: [] }, [{ id: 'l3', isMain: true, item: item('jersey', 'TEXTILE') }], 'goat')).toEqual({ kind: 'bom', pick: { kind: 'add' } })
    expect(leatherPress({ leathers: [] }, [], 'goat')).toEqual({ kind: 'bom', pick: { kind: 'add' } })
  })
  // owr-s4-20c (moved; look round 4 SP-7 / W80, C9 — 15b open point 4; design mat.js:40 "<part> · the customer picks: <A or B>", "not
  // chosen yet" when none, ALWAYS on the main line): the names are the ONE main-material rule's (the leathers read's `mainMaterial`), one
  // leather too; none → "not chosen yet"; not read → nothing.
  it('the main row: "the customer picks: Cowhide or Kangaroo" (en + it), one leather too, "not chosen yet" when none', () => {
    expect(customerPicksOf({ mainMaterial: ['Cowhide', 'Kangaroo'] }, 'en')).toEqual({ key: 'mat.list.picks', params: { names: 'Cowhide or Kangaroo' } })
    expect(customerPicksOf({ mainMaterial: ['Cowhide', 'Kangaroo'] }, 'it')).toEqual({ key: 'mat.list.picks', params: { names: 'Cowhide o Kangaroo' } })
    expect(customerPicksOf({ mainMaterial: ['Seed cowhide 1.2 mm'] }, 'en')).toEqual({ key: 'mat.list.picks', params: { names: 'Seed cowhide 1.2 mm' } })
    expect(customerPicksOf({ mainMaterial: [] }, 'en')).toEqual({ key: 'mat.list.picksNone' })
    expect(customerPicksOf(null, 'en')).toBeNull()
    const en = createTranslator('en', CATALOGUE.en['products-bom-depth']!)
    const ti = createTranslator('it', CATALOGUE.it['products-bom-depth']!)
    expect(en('mat.list.picks', { names: 'Cowhide or Kangaroo' })).toBe('the customer picks: Cowhide or Kangaroo')
    expect(en('mat.list.picksNone')).toBe('the customer picks: not chosen yet')
    expect(ti('mat.list.picksNone')).toBe('il cliente sceglie: non ancora scelto')
  })
  it('the leathers\' refusals say why in words (409 refusal/<CODE>), nothing reloads', () => {
    for (const code of ['NOT_DRAFT', 'NO_MAIN_LINE', 'NOT_LEATHER', 'MAIN_TAKEN_OUT', 'TWICE', 'SHARED_GROUP']) {
      const problem = writeProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: `refusal/${code}` }]))
      expect(problem, code).toMatchObject({ key: `problem.write.leather.${code}`, reload: false })
      for (const locale of LOCALES) expect(CATALOGUE[locale].products![`problem.write.leather.${code}`], `${locale} ${code}`).toBeTruthy()
    }
  })
  it('Main material draws the product\'s leathers and writes them through onLeathers; the words are the design\'s (en + it)', () => {
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('if (plan.kind === \'set\') void actions?.onLeathers?.(plan.itemIds)')
    const table = readFileSync(new URL('./view/MaterialTable.tsx', import.meta.url), 'utf8')
    // owr-s4-20c (moved): the picks' words come from customerPicksOf (one leather too, "not chosen yet") on THE main line
    expect(table).toContain("{row.id === mainLineId && picks ? ` · ${'params' in picks ? t(picks.key, picks.params) : t(picks.key)}` : ''}")
    const en = CATALOGUE.en['products-bom-depth']!
    expect(en['mat.main.info']).toBe('The leathers this product can be made in. The customer picks one on the order line.')
    expect(en['mat.main.noLeather']).toBe('No leather is chosen yet: the product cannot be released.')
    for (const key of ['mat.main.mainStays', 'mat.list.picks', 'mat.list.picksNone']) for (const locale of LOCALES) expect(CATALOGUE[locale]['products-bom-depth']![key], `${locale} ${key}`).toBeTruthy()
  })
})

// owr-s4-6 (C6; prototype mat.js:40-46; lead 68 answer 2, walk 80): "Wait, days" and "Cost, one piece" typed in the row — the MATERIAL's
// own lead time and price per unit, for every product; refused in words (the old value stays); never a per-line override.
describe('C6 — Wait and Cost typed in the Materials row', () => {
  it('Wait: a whole number from 0 to 365; empty clears the material\'s own; the same number sends nothing', () => {
    expect(waitWriteOf('12', 10)).toEqual({ days: 12 })
    expect(waitWriteOf(' 0 ', null)).toEqual({ days: 0 })
    expect(waitWriteOf('10', 10)).toBeNull()
    expect(waitWriteOf('', 10)).toEqual({ days: null })
    expect(waitWriteOf('', null)).toBeNull()
    for (const wrong of ['366', '-1', '2.5', 'abc', '1000']) expect(waitWriteOf(wrong, 10), wrong).toEqual({ problem: 'mat.list.problem.wait' })
  })
  it('Cost: the price per unit, 0 to 99999, at most 4 decimals ("12,50" → "12.5"); the same price sends nothing', () => {
    expect(costWriteOf('12,50', '11')).toEqual({ standardCost: '12.5' })
    expect(costWriteOf('12.00', null)).toEqual({ standardCost: '12' })
    expect(costWriteOf('0', null)).toEqual({ standardCost: '0' })
    expect(costWriteOf('12.5', '12.5000')).toBeNull()
    expect(costWriteOf('', null)).toBeNull()
    for (const wrong of ['100000', '-3', '1.23456', 'abc', '']) expect(costWriteOf(wrong, '12'), wrong).toEqual({ problem: 'mat.list.problem.cost' })
  })
  it('the owner on a draft types the wait in the row; the production manager (no material right) reads it', () => {
    const owner = renderView(StyleDesign, recordModel('owner', { tab: 'bom' }), 'en')
    expect(owner).toContain(': the days it takes to come"')
    const production = renderView(StyleDesign, recordModel('production', { tab: 'bom' }), 'en')
    expect(production).not.toContain(': the days it takes to come"')
    expect(production).not.toContain(': the price of one unit"')
  })
  it('both writes are the material\'s own routes (lead time; the price with product.materials.cost), each tip says every product', () => {
    const table = readFileSync(new URL('./view/MaterialTable.tsx', import.meta.url), 'utf8')
    expect(table).toContain('const waitTyped = editable && model.can.materialsManage === true')
    expect(table).toContain("const costTyped = shown && model.can.materialsCost === true && style.status !== 'ARCHIVED'")
    expect(table).toContain('void actions?.onMaterialWait?.({ id: line.item.id, version }, plan.days)')
    expect(table).toContain('void actions?.onMaterialCost?.({ id: material.id, version: material.version }, plan.standardCost)')
    const container = readFileSync(new URL('../record/StyleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain('await setLeadTime(api, material, days)')
    expect(container).toContain('await setStandardCost(api, material, standardCost)')
    const api = readFileSync(new URL('../../materials/api.ts', import.meta.url), 'utf8')
    expect(api).toContain('`${path(material.id)}/lead-time`')
    const en = CATALOGUE.en['products-bom-depth']!
    expect(en['mat.list.tip.cost']).toBe('{name}: the price for every product')
    expect(en['mat.list.tip.wait']).toBe('{name}: the days it takes to come. It changes for every product that uses it.')
    expect(en['mat.list.problem.wait']).toBe('{name}: type a number from 0 to 365. The old value stays.')
    expect(en['mat.list.problem.cost']).toBe('{name}: type an amount from 0 to 99999, for example 12.50. The old amount stays.')
    for (const key of ['mat.list.input.wait', 'mat.list.input.cost', 'mat.list.tip.wait', 'mat.list.tip.cost', 'mat.list.perUnit', 'mat.list.onePiece', 'mat.list.problem.wait', 'mat.list.problem.cost']) for (const locale of LOCALES) expect(CATALOGUE[locale]['products-bom-depth']![key], `${locale} ${key}`).toBeTruthy()
  })
})

// owr-s4-14b (look round 2, rows SP-7, SP-8, W80; prototype mat.js:37-59, prod.js:73): the owner's leather chips solid on a draft, ONE truth
// between the head and Main material, no "cannot be released" on a released revision, Each size up on a draft too, the owner's lock line,
// each number of "Open orders need" its own plural, and a role that reads only its own orders never told there is none.
describe('owr-s4-14b — Materials as the design', () => {
  const item = (id: string, kind: string, name = id) => ({ id, code: id, name, kind, status: 'ACTIVE', baseUom: 'M2' }) as unknown as BomLine['item']
  const choices = [
    { itemId: 'cow', code: 'cow', name: 'Seed cowhide 1.2 mm', nameI18n: null },
    { itemId: 'goat', code: 'goat', name: 'Seed goatskin offcuts', nameI18n: null },
  ]
  // The seed's case: a shared library group (its values name no material), a leather line that is NOT the main line.
  const shared = { leathers: [{ valueId: 'v1', itemId: null, code: 'COW', name: 'Cowhide', nameI18n: null, main: false }], choices }
  const noMain = [{ id: 'l1', isMain: false, item: item('cow', 'LEATHER', 'Seed cowhide 1.2 mm') }]

  it('SP-7: the chips are held only by the draft and the right while a press is the BOM pick — never by the read\'s "why not"', () => {
    expect(leatherChipsHeld({ editable: true, busy: false, mainIsLeather: false, readHeld: 'A shared group: read only here.' })).toBeNull()
    expect(leatherChipsHeld({ editable: true, busy: false, mainIsLeather: true, readHeld: 'A shared group: read only here.' })).toBe('read')
    expect(leatherChipsHeld({ editable: false, busy: false, mainIsLeather: false, readHeld: null })).toBe('frozen')
    expect(leatherChipsHeld({ editable: true, busy: true, mainIsLeather: false, readHeld: null })).toBe('busy')
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain("leatherChipsHeld({ editable, busy: model.busy, mainIsLeather, readHeld: view?.held ? view.held[locale] : null })")
    expect(tab).not.toContain("view?.held ? view.held[locale] : model.busy")
  })
  // owr-s4-15b (look round 3 SP-7 / W80, moved): the head, the card, the gate, the Overview and the sheet read ONE rule — the leathers read's
  // `mainMaterial` (factory-domain sheet/paper mainMaterialNamesOf: the leathers, else the main line, else the leather lines). The seed's
  // case (a leather line that is not the main line) HAS its leather now: the head names it and the card presses it.
  it('SP-7: ONE truth — the head names the main material of the ONE rule; the card presses the seed\'s leather line', () => {
    expect(chosenLeatherNamesOf({ mainMaterial: ['Seed cowhide 1.2 mm'] })).toEqual(['Seed cowhide 1.2 mm'])
    expect(chosenLeatherNamesOf({ mainMaterial: [] })).toEqual([])
    expect(chosenLeatherNamesOf(null)).toBeNull()
    const facts = lineFactsOf({ lines: noMain.map((line) => ({ ...bom.lines[0]!, id: line.id, isMain: false, item: { ...bom.lines[0]!.item, id: 'cow', kind: 'LEATHER', name: 'Seed cowhide 1.2 mm' } })) as BomLine[] }, null, null)
    expect(topLineOf(facts, null, chosenLeatherNamesOf({ mainMaterial: ['Seed cowhide 1.2 mm'] })).leathers).toEqual(['Seed cowhide 1.2 mm'])
    // pressed: no leathers and no main line → the leather lines of the list; a library group whose values name no material → none pressed
    expect(productLeathersOf({ leathers: [] }, noMain)).toEqual(['cow'])
    expect(productLeathersOf(shared, noMain)).toEqual([])
    expect(leathersWord(['Kangaroo', 'Cowhide'], 'en')).toBe('Kangaroo or Cowhide')
    expect(leathersWord(['Kangaroo', 'Cowhide'], 'it')).toBe('Kangaroo o Cowhide')
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain("isProtective(style) ? chosenLeatherNamesOf(model.leathers?.status === 'ready' ? model.leathers.value : null) : null")
    expect(CATALOGUE.en['products-bom-depth']!['mat.top.noLeather']).toBe('the leather is not chosen yet')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-bom-depth']!['mat.top.noLeather'], locale).toBeTruthy()
  })
  it('SP-7: "No leather is chosen yet: the product cannot be released." only on a draft — a released revision draws its leathers pressed, no line', () => {
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    // owr-s4-15b (moved): the sentence is the release gate's answer — lacksLeather on the ONE main material, on a draft only.
    expect(tab).toContain('const noLeather = draft && view !== null && lacksLeather(style, view.mainMaterial)')
    expect(tab).toContain("noLeather ? td('mat.main.noLeather')")
    expect(tab).toContain("<MainSection style={style} bom={bom} facts={facts} editable={editable} draft={revision.status === 'DRAFT'} model={model} actions={actions} />")
  })
  it('SP-8: Each size up for every product made in sizes — a draft that may also be made to measure keeps the column', () => {
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('const sized = bom.sizes.length > 1')
    expect(tab).not.toContain('const sized = !style.mtmAllowed && bom.sizes.length > 1')
  })
  it('SP-8: the owner\'s lock line "… A cost can change at any time." (en + it); the designer reads the Wait (no material right)', () => {
    expect(CATALOGUE.en['products-overview']!['mat.lockCost']).toBe('Version {revision} is released: its material list is frozen. A cost can change at any time.')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-overview']!['mat.lockCost'], locale).toBeTruthy()
    const lock = readFileSync(new URL('../record/view/LockLine.tsx', import.meta.url), 'utf8')
    expect(lock).toContain(') : start && !startHeld ? (')
    // Kept, why: the Wait writes the MATERIAL's lead time under product.materials.manage (lead 68 § 7.2); the designer's template holds none.
    const designer = renderView(StyleDesign, recordModel('designer', { tab: 'bom' }), 'en')
    expect(designer).not.toContain(': the days it takes to come"')
  })
  it('W80: "12 pieces in 1 open order." — each number its own plural, en + it; the old two-number key is gone', () => {
    const en = createTranslator('en', CATALOGUE.en['products-bom-depth']!)
    const ti = createTranslator('it', CATALOGUE.it['products-bom-depth']!)
    expect(`${en('mat.open.pieces', { count: 12 })} ${en('mat.open.inOrders', { count: 1 })}`).toBe('12 pieces in 1 open order.')
    expect(`${en('mat.open.pieces', { count: 1 })} ${en('mat.open.inOrders', { count: 3 })}`).toBe('1 piece in 3 open orders.')
    expect(`${ti('mat.open.pieces', { count: 12 })} ${ti('mat.open.inOrders', { count: 1 })}`).toBe('12 pezzi in 1 ordine aperto.')
    expect(`${ti('mat.open.pieces', { count: 1 })} ${ti('mat.open.inOrders', { count: 2 })}`).toBe('1 pezzo in 2 ordini aperti.')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-bom-depth']!['mat.open.answer'], locale).toBeUndefined()
  })
  it('W80: a role that reads only its own orders (orders.view.own) is never told "No open order has this product."', () => {
    expect(abilitiesOf(['product.styles.view', 'orders.view.own']).ordersAll).toBe(false)
    expect(abilitiesOf(['product.styles.view', 'orders.view']).ordersAll).toBe(true)
    const tab = readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain("td(own ? 'mat.open.noneOwn' : 'mat.open.none')")
    expect(tab).toContain("td(own ? 'mat.open.inOrdersOwn' : 'mat.open.inOrders', { count: orders })")
    expect(CATALOGUE.en['products-bom-depth']!['mat.open.noneOwn']).toBe('No open order of yours has this product.')
    for (const key of ['mat.open.noneOwn', 'mat.open.inOrdersOwn_one', 'mat.open.inOrdersOwn_other', 'mat.open.pieces_one', 'mat.open.pieces_other', 'mat.open.inOrders_one', 'mat.open.inOrders_other'])
      for (const locale of LOCALES) expect(CATALOGUE[locale]['products-bom-depth']![key], `${locale} ${key}`).toBeTruthy()
  })
})

// owr-s4-15b (look round 3, rows SP-7 b–c, W80; prototype mat.js:15, :32, :40, :49-50, :53-54, v2.css:854): the Materials tab's look.
describe('owr-s4-15b — Materials look as the design', () => {
  const tab = () => readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')
  const table = () => readFileSync(new URL('./view/MaterialTable.tsx', import.meta.url), 'utf8')
  const css = () => readFileSync(new URL('../record/product.css', import.meta.url), 'utf8')
  it('SP-7 b: the Main material chips are 34 px (a phone 44 px), as the other product tabs\' chips', () => {
    expect(tab()).toContain('<span className="fw-pd-chips fw-pd-mainchips" role="group"')
    expect(css()).toMatch(/\.fw-pd-mainchips \.nds-fchip \{ height: 34px; padding: 0 13px; border-radius: 17px;/)
    expect(css()).toMatch(/\.fw-pd-mainchips \.nds-fchip \{ height: 44px; border-radius: 22px; \}/)
  })
  it('SP-7 c: a row\'s sub line is its part (and the main line\'s picks) — never the material\'s code', () => {
    expect(table()).not.toContain('{line.item.code} · {section}')
    expect(table()).toMatch(/<span className="fw-pd-mt-sub">\s*\{section\}/)
  })
  it('W80: the add row\'s unit starts on "pcs" (it "pz") before a material is picked', () => {
    expect(table()).toContain("<option value=\"\">{tp('uom.PCS')}</option>")
    expect(CATALOGUE.en.products!['uom.PCS']).toBe('pcs')
    expect(CATALOGUE.it.products!['uom.PCS']).toBe('pz')
  })
  it('W80: What an order needs starts at ONE piece in the base size', () => {
    expect(tab()).toContain("const [piecesText, setPiecesText] = useState('1')")
    expect(tab()).not.toContain("useState('10')")
    expect(tab()).toContain("useState<string>(bom.style.baseSize ?? bom.sizes[0]?.code ?? '')")
  })
  it('W80: "Order first: **<name>**." — the name bold (en + it), drawn by the ONE `**…**` rule', () => {
    const en = createTranslator('en', CATALOGUE.en['products-bom-depth']!)
    const ti = createTranslator('it', CATALOGUE.it['products-bom-depth']!)
    expect(en('mat.before.answer', { name: 'Leather', count: 21 })).toBe('Order first: **Leather**. It takes 21 days.')
    expect(ti('mat.before.answer', { name: 'Pelle', count: 1 })).toBe('Ordina prima: **Pelle**. Ci mette 1 giorno.')
    expect(tab()).toContain("rich(td('mat.before.answer', { name: waits[0].name, count: waits[0].wait ?? 0 }))")
  })
  it('W80: the Material list has no extra line under its head; its ⋯ stays (it holds Export and Import, kept why)', () => {
    expect(tab()).not.toContain("answer={t('bom.intro'")
    expect(tab()).toContain("triggerProps={{ 'aria-label': td('mat.list.more') }}")
    expect(tab()).toContain('onSelect: () => actions?.onExportBom?.(format)')
    expect(tab()).toContain('onSelect: () => actions?.onImportBom?.()')
  })
})

// owr-s4-20c (look round 4 SP-7 / W80, C9 — replaces owr-s4-6's "picks only with ≥ 2 leathers", 15b open point 4; prototype mat.js:20 the
// main line = the first line when it is a leather of a protective product, :40 its sub line, :46 `edit && !r.main` no ×; mat.js:57, :59
// `kv`, v2.css:883 three a row; Dina's 403). Written, not run (Owner rule).
describe('owr-s4-20c — the main line by the ONE rule, its sub line always, no ×; What an order needs three a row; no read the role may not make', () => {
  const item = (id: string, kind: string) => ({ id, code: id, name: id, kind, status: 'ACTIVE', baseUom: 'M2' }) as unknown as BomLine['item']
  const table = () => readFileSync(new URL('./view/MaterialTable.tsx', import.meta.url), 'utf8')
  const tab = () => readFileSync(new URL('./view/BomTab.tsx', import.meta.url), 'utf8')

  it('the main line: the marked one, else the first leather line of the list (JKT-01\'s unmarked leather line), else none', () => {
    expect(mainLineIdOf([{ id: 'l1', seq: 10, isMain: false, item: item('zip', 'TRIM') }, { id: 'l2', seq: 20, isMain: true, item: item('jersey', 'TEXTILE') }, { id: 'l3', seq: 30, isMain: false, item: item('cow', 'LEATHER') }])).toBe('l2')
    expect(mainLineIdOf([{ id: 'l1', seq: 10, isMain: false, item: item('zip', 'TRIM') }, { id: 'l4', seq: 40, isMain: false, item: item('goat', 'LEATHER') }, { id: 'l3', seq: 30, isMain: false, item: item('cow', 'LEATHER') }])).toBe('l3')
    expect(mainLineIdOf([{ id: 'l1', seq: 10, isMain: false, item: item('zip', 'TRIM') }])).toBeNull()
    expect(mainLineIdOf([])).toBeNull()
  })

  it('the sub line is "<part> · the customer picks: …" on THE main line only — no "main material" word; the main line has no ×', () => {
    expect(table()).toContain('const mainLineId = mainLineIdOf(bom.lines)')
    expect(table()).not.toContain("t('mat.list.mainWord')")
    expect(table()).toContain('{editable && row.id !== mainLineId && !fact?.main && (row.structure?.groupedLineIds.length ?? 0) === 0 ? (')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-bom-depth']!['mat.list.mainWord'], locale).toBeUndefined()
  })

  it('W80: What an order needs (and Open orders need) in the design\'s kv — as many 170 px columns as fit (three a row at 1440), two on a phone', () => {
    const need = tab().slice(tab().indexOf('function NeedTable('), tab().indexOf('function OrderNeedSection('))
    expect(need).toContain('className="fw-pd-kv"')
    expect(need).not.toContain('columns={2}')
    const css = readFileSync(new URL('../record/product.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-pd-kv.nds-kv { grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: var(--nds-space-10) var(--nds-space-18); }')
    expect(css).toMatch(/@media \(max-width: 719px\) \{\n {2}\.fw-pd-kv\.nds-kv \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/)
  })

  it('W80 (Dina): a role without product.materials.view never asks a material\'s own read (it answered 403)', () => {
    const record = readFileSync(new URL('../record/StyleRecord.tsx', import.meta.url), 'utf8')
    const load = record.slice(record.indexOf('const loadMaterial = (itemId: string) => {'), record.indexOf('const materialSeq = useRef(0)'))
    // (who may only pick asks the product's own door for the name, the units and the colours)
    expect(load).toMatch(/if \(!can\.materials\) \{[\s\S]*?return\n {4}\}/)
    expect(load.indexOf('if (!can.materials) {')).toBeLessThan(load.indexOf('getMaterial(api, itemId)'))
    expect(load.indexOf('return\n    }')).toBeLessThan(load.indexOf('getMaterial(api, itemId)'))
    expect(abilitiesOf(['product.styles.view', 'product.bom.view', 'product.drafts.edit']).materials).toBe(false)
    expect(abilitiesOf(['product.styles.view', 'product.materials.view']).materials).toBe(true)
  })
})
