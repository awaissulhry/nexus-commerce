import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LEAN_GROUPS } from '../list/lean'
import { WAIT_TONE, waitingChipsOf, workCardTilesOf } from './view/WorkCard'
import { WORK_COLUMN_GROUPS, workColumnGroupsOf } from './view/WorkTab'
import type { BandChip, BandPicture } from './work-band'

/**
 * owr-s2-10c step 3 (O10a, look round 2 Batch F row C-O10a; prototype rec.js custBody work :200-203, ordersGrid :184) — the customer's Work
 * tab as the design: the card's six counter tiles (not the shared groups band), the yellow line "What waits:" with only what waits, the
 * row "Before an order", "Show all" while a group is shown, and the strip ORDER · WHAT · WORK · TALK over the sheet. Written, not run.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (key: string) => key

const picture = (counts: Partial<Record<string, number | null>>, state: BandPicture['state'] = 'ready'): BandPicture => ({
  groups: (['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DONE', 'CANCELLED'] as const).map((phase) => ({ phase, count: counts[phase] ?? 0, door: { kind: 'phase', phase } })),
  total: 9,
  state,
})

const chip = (tile: BandChip['tile'], read: BandChip['read']): BandChip => ({ tile, group: 'us', first: false, read, value: read.status === 'ready' ? String(read.count) : '—', tone: 'quiet' })

describe('O10a card: the six counter tiles of the design (Cancelled is no tile), a press filters, pressed while shown', () => {
  it('the six groups in order with the design’s words, icons and tones; the band’s counts; null while read', () => {
    const tiles = workCardTilesOf({ picture: picture({ NOT_SENT: 1, IN_PRODUCTION: 2, DONE: 3, CANCELLED: 4 }), shown: null }, words, null)
    expect(tiles.map((tile) => tile.key)).toEqual([...LEAN_GROUPS])
    expect(tiles.map((tile) => tile.label)).toEqual(LEAN_GROUPS.map((group) => `lean.group.${group}`))
    expect(tiles.map((tile) => tile.tone)).toEqual(['violet', 'blue', 'orange', 'emerald', 'cyan', 'emerald'])
    expect(tiles.map((tile) => tile.count)).toEqual([1, 0, 2, 0, 0, 3])
    expect(tiles.every((tile) => tile.onClick === undefined)).toBe(true)
    const reading = workCardTilesOf({ picture: { ...picture({}), groups: picture({}).groups.map((group) => ({ ...group, count: null })) }, shown: null }, words, null)
    expect(reading.every((tile) => tile.count === null)).toBe(true)
  })

  it('with the band’s door: each tile is a button, pressed while its group is the one shown', () => {
    const pressed: string[] = []
    const tiles = workCardTilesOf({ picture: picture({ IN_PRODUCTION: 2 }), shown: 'IN_PRODUCTION' }, words, (group) => pressed.push(group.phase))
    expect(tiles.find((tile) => tile.key === 'IN_PRODUCTION')?.pressed).toBe(true)
    expect(tiles.find((tile) => tile.key === 'READY')?.pressed).toBe(false)
    tiles.find((tile) => tile.key === 'READY')?.onClick?.()
    expect(pressed).toEqual(['READY'])
  })
})

describe('O10a card: "What waits:" draws only what waits (or a failed read); none: no line', () => {
  it('a 0, a reading chip and a ready 0 are left out; a count above 0 and a failed read stay, in order', () => {
    const chips = [chip('requests', { status: 'ready', count: 0, more: false }), chip('late', { status: 'ready', count: 1, more: false }), chip('deposit', { status: 'reading' }), chip('tasks', { status: 'failed' })]
    expect(waitingChipsOf(chips).map((item) => item.tile)).toEqual(['late', 'tasks'])
    expect(waitingChipsOf([chip('late', { status: 'ready', count: 0, more: false })])).toEqual([])
  })

  it('each fact in its tone: late red, ours yellow, the customer’s slate, the tasks blue', () => {
    expect(WAIT_TONE).toEqual({ requests: 'yellow', replies: 'yellow', late: 'red', deposit: 'slate', customer: 'slate', tasks: 'blue' })
  })

  it('the body keeps today’s doors and windows (requests, replies, late, deposit, customer, tasks) and the Before-an-order links', () => {
    const body = read('./view/WorkCard.tsx')
    for (const door of ["chip.tile === 'requests' && model.requestsHref", "chip.tile === 'replies' && model.repliesHref", "actions.onView?.(view)", 'actions.onWindow?.(which)', 'actions.onRetry?.(chip.tile)']) expect(body, door).toContain(door)
    expect(body).toContain('<AnswerLine icon={<Hourglass aria-hidden />} tone="yellow">')
    expect(body).toContain("{t('customers.tab.quotes')} <ChevronRight size={14} aria-hidden />")
    expect(body).toContain('<OfficeTiles tiles={tiles}')
  })
})

describe('O10a sheet: the strip ORDER · WHAT · WORK · TALK over the Work columns (none on Money)', () => {
  it('four groups, the design’s tones; every column that joins a wider room rides with WORK', () => {
    expect(WORK_COLUMN_GROUPS.map((group) => group.id)).toEqual(['order', 'what', 'work', 'talk'])
    expect(WORK_COLUMN_GROUPS.map((group) => group.tone)).toEqual(['slate', 'slate', 'orange', 'blue'])
    const work = WORK_COLUMN_GROUPS.find((group) => group.id === 'work')!.columns
    for (const id of ['whereItIs', 'promised', 'customerUrgency', 'waitingOn', 'deposit', 'shipped', 'priority', 'units', 'orderDate', 'supervisor']) expect(work).toContain(id)
    expect(workColumnGroupsOf(words).map((group) => group.label)).toEqual(['customers.work.cols.order', 'customers.work.cols.what', 'customers.work.cols.work', 'customers.work.cols.talk'])
  })

  it('the tab hands the groups to the sheet’s model only on the Work columns; the sheet hands them to the list frame’s ONE prop', () => {
    expect(read('./view/WorkTab.tsx')).toContain("...(columnSet === 'money' ? {} : { columnGroups: workGroups }),")
    expect(read('../../orders/list/list-model.ts')).toContain('columnGroups?: readonly ListColumnGroup[] | null')
    expect(read('../../orders/list/view/OrdersListView.tsx')).toContain('{...(model.columnGroups ? { columnGroups: model.columnGroups } : {})')
  })
})

describe('O10a words in en and it (no "⋯")', () => {
  it('customers.work.cols.*, customers.work.card.tiles / waits / info / showAll', () => {
    const keys = ['cols.order', 'cols.what', 'cols.work', 'cols.talk', 'card.tiles', 'card.waits', 'card.info', 'card.showAll']
    for (const locale of LOCALES) {
      const parties = CATALOGUE[locale].parties as Record<string, string>
      for (const key of keys) {
        expect(parties[`customers.work.${key}`], `${locale} ${key}`).toBeTruthy()
        expect(parties[`customers.work.${key}`]).not.toContain('⋯')
      }
    }
    expect((CATALOGUE.en.parties as Record<string, string>)['customers.work.card.showAll']).toBe('Show all')
  })
})
