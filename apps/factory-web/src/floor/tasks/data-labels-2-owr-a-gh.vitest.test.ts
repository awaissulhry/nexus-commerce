import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { URDU } from '../../lib/i18n/messages'
import { settingRows } from './instructions/model'
import { putLastWords, readPutLast } from './mywork/model'
import { reasonWords } from './mywork/repair/model'

/**
 * owr-a-gh-floor-data-labels-2 (glitch hunt, the Urdu walk; lead 43): four floor rows whose API sent no `labelI18n` now carry it and
 * say it in the floor's language — the repair queue's reason (REWORK), the returns dock's reason (RETURN), the put-last mark kept on
 * the tablet (PAUSE) and Instructions' machine class (CLASS). As data-labels part 1: the office's own Urdu wins; a standard row nobody
 * renamed gets the floor catalogue's Urdu; a renamed row keeps its English; Italian and English as before.
 */

const ur = (key: string): string => URDU['floor-data']![key]!

describe('owr-a-gh-floor-data-labels-2', () => {
  it('repair: the office Urdu wins, a standard reason gets the floor Urdu, a renamed one its English; it and en as before', () => {
    const row = (en: string, labelI18n?: Record<string, string>) => ({ reason: { code: 'ALIGNMENT', it: 'Pannelli non allineati', en, ...(labelI18n ? { labelI18n } : {}) } })
    expect(reasonWords(row('Panels not aligned', { ur: 'دفتر کے الفاظ' }), 'ur')).toBe('دفتر کے الفاظ')
    expect(reasonWords(row('Panels not aligned'), 'ur')).toBe(ur('REWORK.ALIGNMENT'))
    expect(reasonWords(row('Our own alignment words'), 'ur')).toBe('Our own alignment words')
    expect(reasonWords(row('Panels not aligned'), 'it')).toBe('Pannelli non allineati')
    expect(reasonWords(row('Panels not aligned'), 'en')).toBe('Panels not aligned')
    expect(reasonWords({ reason: { code: 'GONE', it: null, en: null } }, 'ur')).toBe('GONE')
  })

  it('put-last: the mark keeps the office words in other languages; an older mark still reads and says the standard Urdu', () => {
    const mark = { slotId: 's1', code: 'MATERIAL_WAIT', labelIt: 'In attesa di materiale', labelEn: 'Waiting for material', at: '2026-12-07T08:00:00.000Z' }
    expect(putLastWords(mark, 'ur')).toBe(ur('PAUSE.MATERIAL_WAIT'))
    expect(putLastWords({ ...mark, labelI18n: { ur: 'دفتر کے الفاظ' } }, 'ur')).toBe('دفتر کے الفاظ')
    expect(putLastWords(mark, 'it')).toBe('In attesa di materiale')
    expect(readPutLast(JSON.stringify([mark, { ...mark, slotId: 's2', labelI18n: { ur: 'x' } }, { ...mark, slotId: 's3', labelI18n: { ur: 3 } }])).map((item) => item.slotId)).toEqual(['s1', 's2'])
  })

  it('instructions: the machine class in the floor language', () => {
    const setting = (labelI18n?: Record<string, string>) => ({ seq: 10, machineClass: { code: 'LOCKSTITCH', labelIt: 'Lineare', labelEn: 'Lockstitch', ...(labelI18n ? { labelI18n } : {}) }, stitchType: null, needle: null, thread: null, stitchesPerCm: null }) as unknown as Parameters<typeof settingRows>[0]
    const machine = (s: Parameters<typeof settingRows>[0], language: string) => settingRows(s, language).find((row) => row.key === 'machine')?.value
    expect(machine(setting(), 'ur')).toBe(ur('CLASS.LOCKSTITCH'))
    expect(machine(setting({ ur: 'دفتر کی مشین' }), 'ur')).toBe('دفتر کی مشین')
    expect(machine(setting(), 'it')).toBe('Lineare')
  })

  it('the screens ask in the floor language (repair, dock, put-last, instructions)', () => {
    const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(src('./mywork/repair/view/RepairViews.tsx').match(/reasonWords\(row, dataLanguage\)/g)).toHaveLength(2)
    expect(src('./returns-in/view/ReturnsInView.tsx')).toContain("dataWords({ code: line.reasonCode, ...line.reason }, 'RETURN', dataLanguage)")
    expect(src('./mywork/view/MyWorkView.tsx')).toContain('putLastWords(row.putLast, dataLanguage)')
    expect(src('./mywork/MyWork.tsx')).toContain('labelI18n: picked.labelI18n')
    expect(src('./instructions/view/SpecPages.tsx')).toContain('settingRows(setting, dataLanguage)')
  })
})
