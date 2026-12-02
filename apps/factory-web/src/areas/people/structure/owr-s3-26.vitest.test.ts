import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { chainOf, treeOf } from './model'

/**
 * owr-s3-26 (the data pass of look B-25 and the Merge window, made on the look copy): a closed unit's band goes back to the open unit above
 * it (prototype org.js:124 unitBand); the Merge window as the design's oconf (org.js:236-242): "2 teams become one", choice cards with the
 * unit's picture and no radio dot, ONE note with the people of every unit, Cancel · Merge (no Back).
 */
const unit = (id: string, parentId: string | null) => ({ id, parentId, name: id, kindWord: null, picture: { kind: 'LETTERS' as const, icon: null, colour: 'slate', letters: 'X' }, leader: null, takesOrders: false, closed: false, siteId: 's', people: 0 })

describe('owr-s3-26 — a closed unit goes back to the unit above it', () => {
  it('chainOf starts from the record\'s parent when the unit is not in the tree (closed); a unit in the tree keeps its own line', () => {
    const tree = treeOf([unit('floor', null), unit('team', 'floor')], [])
    expect(chainOf(tree, 'gone').map((row) => row.id)).toEqual([])
    expect(chainOf(tree, 'gone', 'floor').map((row) => row.id)).toEqual(['floor'])
    expect(chainOf(tree, 'team', 'nowhere').map((row) => row.id)).toEqual(['floor'])
    expect(readFileSync(new URL('./StructurePage.tsx', import.meta.url), 'utf8')).toContain('chainOf(tree, terms.unit, unit.value?.parentId ?? null)')
  })
})

describe('owr-s3-26 — the Merge window as the design', () => {
  const view = readFileSync(new URL('./view/StructureWindows.tsx', import.meta.url), 'utf8')
  const merge = view.slice(view.indexOf('export function MergeWindow'), view.indexOf('// ── Close'))
  it('the title for teams, the cards, the note, the foot', () => {
    expect(merge).toContain("t(team ? 'merge.confirmTitleTeams' : 'merge.confirmTitle', { count: ids.length })")
    expect(merge).toContain('className="fw-fs-mchoice"')
    expect(merge).toContain('<Note icon={<Info size={18} aria-hidden />}')
    expect(merge).not.toContain('<Banner tone="info"')
    expect(merge).not.toContain("t('merge.back')")
    expect(merge).toContain("icon: <Layers size={14} aria-hidden /> }}")
  })
  it('the words in en and it', () => {
    for (const locale of ['en', 'it'] as const) {
      const m = CATALOGUE[locale]['factory-structure'] ?? {}
      for (const key of ['confirmTitleTeams_one', 'confirmTitleTeams_other', 'noLeader', 'closedNoteTeam_one', 'closedNoteTeam_other', 'closedNoteUnit_one', 'closedNoteUnit_other']) expect(m[`merge.${key}`], `${locale} ${key}`).toBeTruthy()
      expect(m['merge.closedNote_one'], locale).toBeUndefined()
    }
    const en = CATALOGUE.en['factory-structure'] ?? {}
    expect(en['merge.confirmTitleTeams_other']).toBe('{count} teams become one')
    expect(en['merge.closedNoteTeam_one']).toBe('The other team is closed, not erased: the history stays. A leader who does not lead any more becomes a member.')
  })
})
