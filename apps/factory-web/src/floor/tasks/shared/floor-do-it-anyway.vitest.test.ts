import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OVERRIDE_REASONS, overrideReasonLabel } from '@nexus/factory-domain/production/guards/rules'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { overrideTiles, readyReasonsOf } from './override-reasons'
import { floorOverrideReason } from './view/FloorDoItAnyway'

/** owr-b-64 — the floor's "Do it anyway…": the floor's override tiles first (one tap), "Other" with a few words; en / it / ur. */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-b-64: the reason the floor sheet sends', () => {
  it('a tile is a reason at once (one tap): its English words for the record', () => {
    expect(floorOverrideReason(null, '')).toBeNull()
    expect(floorOverrideReason('COUNTED_AGAIN', '')).toBe('Counted again: the pieces are here')
    expect(floorOverrideReason('COVERING_LINE', 'ignored')).toBe('Helping another line')
  })
  it('"Other" needs a few words (3 characters or more)', () => {
    expect(floorOverrideReason('OTHER', '')).toBeNull()
    expect(floorOverrideReason('OTHER', ' ok ')).toBeNull()
    expect(floorOverrideReason('OTHER', '  The machine is stuck  ')).toBe('Other (say why): The machine is stuck')
  })
})

describe('the ready answers answer what stopped it', () => {
  it('each stop has three of its own and "Other"; a stop without its own keeps the general ones', () => {
    for (const code of ['QUALITY_HOLD', 'FIRST_PIECE_PENDING', 'TAKE_OVER_RUNNING', 'OTHER_RUNNING', 'OVERRIDE_REASON_NEEDED']) {
      const reasons = readyReasonsOf([code])
      expect(reasons, code).toHaveLength(4)
      expect(reasons.at(-1)!.code).toBe('OTHER')
      for (const reason of reasons) expect([reason.label.it, reason.label.ur].every((words) => words.trim() !== ''), reason.code).toBe(true)
      expect(reasons.some((reason) => reason.code === 'EARLIER_LATE'), code).toBe(false)
    }
    expect(readyReasonsOf(['LESS_THAN_BEFORE'])).toBe(OVERRIDE_REASONS)
    expect(readyReasonsOf([])).toBe(OVERRIDE_REASONS)
    expect(floorOverrideReason('QUALITY_COMES', '', readyReasonsOf(['FIRST_PIECE_PENDING']))).toBe('Quality is on the way')
    expect(floorOverrideReason('QUALITY_COMES', '')).toBeNull()
  })
})

describe('owr-b-64: the tiles in the person\'s language', () => {
  it('en, it and ur; a list without Urdu words shows English', () => {
    expect(overrideTiles(OVERRIDE_REASONS, 'ur').map((tile) => tile.label)).toEqual(OVERRIDE_REASONS.map((reason) => reason.label.ur))
    expect(overrideTiles(OVERRIDE_REASONS, 'it').map((tile) => tile.label)).toEqual(OVERRIDE_REASONS.map((reason) => reason.label.it))
    expect(overrideTiles(OVERRIDE_REASONS, 'en')[0]).toMatchObject({ id: 'COUNTED_AGAIN', label: 'Counted again: the pieces are here', tone: 'primary' })
    for (const reason of OVERRIDE_REASONS) expect(reason.label.ur.trim(), reason.code).not.toBe('')
    expect(overrideReasonLabel({ label: { it: 'Altro', en: 'Other' } }, 'ur')).toBe('Other')
  })
  it('every word of the sheet in en, it and ur', () => {
    for (const locale of ['en', 'it', 'ur'] as const) {
      for (const key of ['title', 'lead', 'reason', 'words', 'reasonHint', 'reasonFirst', 'pickFirst', 'cancel', 'busy']) {
        const words = (locale === 'ur' ? readUrdu() : CATALOGUE[locale]['floor-tasks'])?.[`override.${key}`]
        expect(words, `${locale} override.${key}`).toBeTruthy()
      }
    }
  })
})

describe('owr-b-64: the floor window (pins)', () => {
  it('the floor\'s dialog, no icon tile; the tiles; the act held until a reason; ONE icon map for every floor override window', () => {
    const sheet = read('./view/FloorDoItAnyway.tsx')
    expect(sheet).toContain('className="fw-floor-dialog" icon={null}')
    // owr-a-gh-floor-fixed-words (pin moved): the tiles in the floor's language, so their Urdu shows (the page locale hid it).
    expect(sheet).toContain('reasons={overrideTiles(reasons, lang)}')
    expect(sheet).toContain("const held = act.busy ? t('override.busy') : reason ? null : needsNote ? t('override.reasonFirst') : t('override.pickFirst')")
    expect(sheet).toContain('act.run({ reason, codes: warnings.map((warning) => warning.code) })')
    const tablet = read('../scans/view/OverrideDialog.tsx')
    expect(tablet).toContain('overrideTiles(model?.reasons ?? [], lang)')
    expect(tablet).not.toContain('const TILE_ICON')
  })
})

/** The Urdu catalogue as the floor reads it (drafts over English). */
function readUrdu(): Record<string, string> {
  const flat: Record<string, string> = {}
  const walk = (value: unknown, path: string) => {
    if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key)
    else if (typeof value === 'string') flat[path] = value
  }
  walk(JSON.parse(read('../../../../messages/ur/floor-tasks.json')), '')
  return flat
}
