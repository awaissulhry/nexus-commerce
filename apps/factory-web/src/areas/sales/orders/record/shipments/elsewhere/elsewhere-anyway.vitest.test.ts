import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../../lib/api/client'
import { ApiError } from '../../../../../../lib/api/errors'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../../../lib/i18n/messages'
import type { ReadyCell } from '../../../../../warehouse/shipments/api'
import { elsewherePreviewSchema, recordElsewhere, type ElsewherePreview } from './api'
import { afterRefusal, changed, elsewhereBody, emptyForm, liveProblems, previewWarnings, recordableCap, recordableCells, recordHeld } from './model'

/**
 * owr-b-68 (BLOCKS D45; the override kit) — "Record a shipment made elsewhere…" over garments quality has not released yet: goods
 * that left are a past fact. For a person with shipping.unreleased.override the ready read lists a batch style's garments not
 * released yet (`beforeRelease`): those sizes may be recorded, each up to `shippable + beforeRelease`; the preview's warnings are
 * drawn as warnings (never a refusal); Record refused with warnings that may be passed opens "Do it anyway…" and records again with
 * the override. A hard stop stays a refusal in this screen's words. Made-up data only.
 */

const NOW = new Date('2026-11-19T10:00:00.000Z')
const cell = (id: string, over: Partial<ReadyCell> = {}): ReadyCell => ({
  workOrderSizeId: id,
  workOrderId: 'wo',
  workOrderNumber: 'WO-DEMO-0051',
  batchNumber: null,
  siteId: 'site-1',
  salesOrderLineId: 'line-1',
  lineSeq: 1,
  styleCode: 'DEMO-JKT-01',
  styleName: 'Giacca moto Demo',
  colourwayCode: 'BLK',
  colourwayName: 'Nero',
  size: '52',
  pieces: 8,
  released: 0,
  reversed: 0,
  onShipments: 0,
  shippable: 0,
  serialTracked: false,
  ...over,
})
const BEFORE = cell('c1', { beforeRelease: 8 }) // nothing released yet, 8 may leave before their release (for who may)
const preview = (over: Partial<ElsewherePreview> = {}): ElsewherePreview => ({
  order: { id: 'o1', number: 'SO-26-0031' },
  siteId: 'site-1',
  lines: [{ workOrderSizeId: 'c1', label: 'WO-DEMO-0051 BLK 52', quantity: 5, shippable: 0, releasedAt: null, serialTracked: false }],
  earliest: null,
  problems: [],
  holds: { held: false, creditHeld: false, mayRelease: false },
  ddtUsed: false,
  noticeOn: false,
  ddtCitable: true,
  warnings: [{ code: 'SHIP_UNRELEASED', words: 'WO-DEMO-0051 BLK 52: 5 garments are not released yet (made-up).', overridable: true }],
  ...over,
})
const form = (quantities: Record<string, number> = { c1: 5 }) => changed(changed(emptyForm(NOW), { quantities, ddtNumber: '123/2026' }, NOW), { ddtDate: '2026-11-18' }, NOW)
const refusal = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)
const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('owr-b-68 (D45): sizes before their release may be recorded — for the right only', () => {
  it('a cell the read listed with beforeRelease is recordable; one with nothing at all is not', () => {
    const none = cell('c2')
    const released = cell('c3', { released: 2, shippable: 2 })
    expect(recordableCells([BEFORE, none, released]).map((entry) => entry.workOrderSizeId)).toEqual(['c1', 'c3'])
    // Without the right the read sends no beforeRelease: only released garments, as before.
    expect(recordableCells([cell('c1'), released]).map((entry) => entry.workOrderSizeId)).toEqual(['c3'])
  })

  it('the container asks the read for them only for who holds the right (the order page passes it)', () => {
    const container = source('./RecordElsewhere.tsx')
    expect(container).toContain('readyToShip(api, { salesOrderId: order.id, unreleased })')
    expect(container).toContain('unreleased = false }: {')
    const acts = source('../../use-shipments-acts.ts')
    expect(acts).toContain('const unreleased = mayShipUnreleasedOf(permissions)')
    expect(acts).toContain('createElement(RecordElsewhere, { key: order.id, order, prefix, unreleased /* owr-b-68 (BLOCKS D45) */,')
  })

  it('the stepper reaches shippable + beforeRelease; the size says how many are not released yet', () => {
    expect(recordableCap(BEFORE)).toBe(8)
    expect(recordableCap(cell('c4', { shippable: 2, beforeRelease: 3 }))).toBe(5)
    expect(recordableCap(cell('c5', { shippable: 2 }))).toBe(2)
    const dialog = source('./view/ElsewhereDialog.tsx')
    expect(dialog).toContain('const cap = recordableCap(cell)')
    expect(dialog).toContain('const ends = stepperEnds(quantity, cap)')
    expect(dialog).toContain('clampGarments(next, cap)')
    expect(dialog).toContain("unreleased > 0 ? t('elsewhere.notReleasedYet', { count: unreleased }) : null")
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      expect(t('elsewhere.notReleasedYet', { count: 3 }), locale).toBe(locale === 'en' ? '3 not released yet' : '3 non ancora rilasciati')
      expect(t('elsewhere.ahead'), locale).not.toBe('elsewhere.ahead')
    }
  })

  it('the live rules and what holds Record do not hold what the API now lets pass (a batch style before its release)', () => {
    const value = form()
    const problems = liveProblems(value, [BEFORE], preview(), NOW)
    expect(problems).toEqual([])
    expect(recordHeld({ busy: false, form: value, problems, preview: preview(), customer: 'Moto Demo S.r.l.' })).toBeNull()
    // A serial-tracked style never ships before its release: still a field problem.
    const serial = cell('c9', { serialTracked: true, shippable: 1, released: 1 })
    const read = preview({ lines: [{ workOrderSizeId: 'c9', label: 'WO-DEMO-0051 BLK 54', quantity: 2, shippable: 1, releasedAt: null, serialTracked: true }] })
    expect(liveProblems(form({ c9: 2 }), [serial], read, NOW).map((problem) => problem.code)).toContain('NOT_RELEASED')
  })
})

describe('owr-b-68 (D45): the preview\'s warnings are drawn as warnings, never as refusals', () => {
  it('the answer keeps its warnings (absent in an older answer)', () => {
    const parsed = elsewherePreviewSchema.parse(preview())
    expect(parsed.warnings).toEqual([{ code: 'SHIP_UNRELEASED', words: 'WO-DEMO-0051 BLK 52: 5 garments are not released yet (made-up).', overridable: true }])
    const { warnings: _older, ...older } = preview()
    expect(elsewherePreviewSchema.parse(older).warnings).toBeUndefined()
    expect(previewWarnings(elsewherePreviewSchema.parse(older))).toEqual([])
    expect(previewWarnings(null)).toEqual([])
    expect(previewWarnings(preview()).map((warning) => warning.code)).toEqual(['SHIP_UNRELEASED'])
  })

  it('a warning Banner with the API\'s words above the lines — the refusal banner stays the refusal\'s only', () => {
    const dialog = source('./view/ElsewhereDialog.tsx')
    expect(dialog).toContain('const warnings = previewWarnings(preview)')
    expect(dialog).toContain(`<Banner tone="warning" title={t('elsewhere.ahead')}>`)
    expect(dialog).toContain('<li key={warning.code}>{warningWordsIn(warning, locale)}</li>')
    expect(dialog).not.toMatch(/tone="danger"[^>]*elsewhere\.ahead/)
  })
})

describe('owr-b-68 (D45): Record refused with warnings that may be passed → "Do it anyway…" → recorded again with the override', () => {
  it('override/… only: the window with the warnings; a hard check/… in it: the refusal in this screen\'s words, as before', () => {
    const passable = afterRefusal(refusal([{ path: 'override/SHIP_UNRELEASED', message: 'x' }, { path: 'override/ELSEWHERE_HELD_GOODS', message: 'y' }]), 'Moto Demo S.r.l.')
    expect(passable).toEqual({ anyway: [{ code: 'SHIP_UNRELEASED', words: 'x' }, { code: 'ELSEWHERE_HELD_GOODS', words: 'y' }], refusal: null })
    const hard = afterRefusal(refusal([{ path: 'check/SHIP_UNRELEASED', message: 'Serial-tracked garments ship only once released (made-up).' }]), 'Moto Demo S.r.l.')
    expect(hard.anyway).toBeNull()
    expect(hard.refusal).toEqual({ words: { key: 'elsewhere.refusal.state' }, detail: 'Serial-tracked garments ship only once released (made-up).' })
    expect(afterRefusal(refusal([{ path: 'refusal/DDT_NUMBER_USED', message: 'x' }]), 'C').refusal).toEqual({ words: { key: 'elsewhere.ddtUsed' }, detail: null })
  })

  it('the resend\'s body carries the override (the reason and the codes) under a new Idempotency-Key', async () => {
    const override = { reason: 'The van left on Monday', codes: ['SHIP_UNRELEASED'] }
    const first = elsewhereBody('o1', form(), [BEFORE])
    expect(first).not.toHaveProperty('override')
    expect(first.lines).toEqual([{ workOrderSizeId: 'c1', quantity: 5 }])
    const again = elsewhereBody('o1', form(), [BEFORE], override)
    expect(again).toEqual({ ...first, override })
    const posts: Array<{ path: string; body: unknown; key?: string }> = []
    const api = { post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => (posts.push({ path, body: options.body, key: options.idempotencyKey }), { shipment: { id: 'sh1' }, warnings: [] }) } as unknown as ApiClient
    await recordElsewhere(api, again, 'key-2')
    expect(posts).toEqual([{ path: '/shipping/shipments/elsewhere', body: again, key: 'key-2' }])
    const container = source('./RecordElsewhere.tsx')
    expect(container).toContain('if (override) key.current = newIdempotencyKey()')
    expect(container).toContain('recordElsewhere(api, elsewhereBody(order.id, form, list, override), key.current)')
    expect(container).toContain('const next = afterRefusal(error, customer)')
    expect(container).toContain('onAnyway: (override) => record(override),')
    // The kit's ONE window, with the Record button's own words; the view fetches nothing.
    const dialog = source('./view/ElsewhereDialog.tsx')
    expect(dialog).toContain("act={{ words: t('elsewhere.record', { count }), run: (override) => actions?.onAnyway?.(override), busy: model.busy }}")
    expect(dialog).not.toMatch(/useOfficeApi|previewElsewhere\(|recordElsewhere\(|readyToShip\(/)
  })
})
