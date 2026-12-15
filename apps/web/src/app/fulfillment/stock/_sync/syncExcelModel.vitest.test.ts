import { describe, expect, it } from 'vitest'
import {
  excelExportQuery, excelScopeWords, excelStep, minutesLeft, previewName, previewTitle, readApply, readPreview, resultParts, resultWords,
} from './syncExcelModel'
import { parseSyncParams } from './syncParams'

describe('Excel round trip (ST-14, S18b, SK-3)', () => {
  it('a preview needs its id and time; a refusal keeps the server’s words', () => {
    const ok = readPreview(200, { changes: [{ lane: 'LISTING', key: 'A · Amazon IT', field: 'mode', from: 'FOLLOW', to: 'PINNED' }], skipped: [{ key: 'B', reason: 'FBA (Amazon-managed)' }], previewId: 'abc123def', madeAt: '2026-12-15T10:44:00Z', validUntil: '2026-12-15T10:59:00Z' })
    expect('preview' in ok && ok.preview.changes).toHaveLength(1)
    expect(readPreview(200, { changes: [] })).toEqual({ error: 'The preview came without its id: preview the file again.' })
    expect(readPreview(400, { error: 'No file attached' })).toEqual({ error: 'No file attached' })
  })

  it('apply: done with changedSincePreview, preview again on PREVIEW_* (nothing written), failed otherwise', () => {
    const done = readApply(200, { applied: 5, failed: [{ key: 'M', error: 'timeout' }], skipped: [], changedSincePreview: [{ key: 'G', field: 'mode', from: 'FOLLOW', now: 'PAUSED' }], recascadeQueued: 3 })
    expect(done.kind).toBe('done')
    if (done.kind !== 'done') return
    expect(resultWords(done.result)).toBe('5 applied · 1 failed · 1 waits for a new preview')
    expect(resultParts(done.result).map((p) => p.key)).toEqual(['applied', 'failed', 'waiting'])
    expect(readApply(410, { code: 'PREVIEW_EXPIRED', error: 'The preview is older than 15 minutes.' })).toMatchObject({ kind: 'previewAgain', code: 'PREVIEW_EXPIRED' })
    expect(readApply(409, { code: 'PREVIEW_MISMATCH', error: 'x' }).kind).toBe('previewAgain')
    expect(readApply(500, { error: 'boom' })).toEqual({ kind: 'failed', sentence: 'Import failed: boom' })
  })

  it('names the preview, its minutes left, its title and the step', () => {
    expect(previewName('ab-12cd34ef')).toBe('P-AB12CD')
    const now = Date.parse('2026-12-15T10:50:00Z')
    expect(minutesLeft({ madeAt: '2026-12-15T10:44:00Z', validUntil: '2026-12-15T10:59:00Z' }, now)).toBe(9)
    expect(minutesLeft({ madeAt: '2026-12-15T10:00:00Z', validUntil: null }, now)).toBe(0)
    expect(previewTitle({ changes: [{ lane: 'L', key: 'a', field: 'mode', from: '', to: '' }], skipped: [] })).toBe('Preview: 1 change, 0 rows skipped')
    expect([excelStep(false, false), excelStep(true, false), excelStep(false, true)]).toEqual([2, 3, 4])
  })

  it('the export is scoped to the page’s filters (+ Lane), or one product', () => {
    const s = parseSyncParams('market=IT,DE&q=GALE&lane=SHARED&excel=1')
    expect(excelExportQuery(s)).toBe('market=IT%2CDE&q=GALE&lane=SHARED')
    expect(excelScopeWords(s)).toBe('Market: IT, DE · Lane: SHARED · search “GALE”')
    const p = parseSyncParams('excel=1&master=m1')
    expect(excelExportQuery(p)).toBe('masterId=m1')
    expect(excelScopeWords(p, 'GALE Touring Jacket')).toBe('GALE Touring Jacket only')
    expect(excelScopeWords(parseSyncParams('excel=1'))).toBeNull()
  })
})
