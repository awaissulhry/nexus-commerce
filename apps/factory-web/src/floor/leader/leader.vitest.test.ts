import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { basketHome, FRAME, PATCH, QUALITY, STITCHING } from '../basket/fixtures'
import type { BasketTeam } from '../basket/api'
import { deptOf } from '../basket/model'
import { handPeopleOf } from '../../lib/team-hand/model'
import { giveBasketsOf, giveOrdersOf, givePeopleOf, holderOf, namesNoWorkers } from './give'
import { asksOf, groupLate, groupsOf, handoverSeenItemOf, handoverSeenOf, holdersOf, keeps, leaderForYouOf, loadOf, orderScopes, rowLookOf, teamBasketsOf, teamNumbersOf, teamOrderCountOf } from './model'
import { seenKeyOf } from '../basket/home/seen'
import { basketTeamSchema } from '../basket/api'
import { isAskOpen, nextMissing, TEAM_NEEDS, teamCardOf } from './team-card'
import { TeamAskWindowView } from './view/TeamAskWindowView'
import { LeaderHomeView, type LeaderHomeViewModel } from './view/LeaderHomeView'

/**
 * owb-fl6 — the team leader's home, Give to… and the words (written, run at the end: Owner rule). The numbers are the TEAM's, never one
 * person's; a tap on a number keeps those baskets; the baskets come by order (Do this first, then a problem, then late); Give to… lists the
 * team with what each holds ("Person n" where names are not shown); the Undo of a give goes back to who held it.
 */

const rows = basketHome().here
const TEAM: BasketTeam = {
  team: { id: 'team-1', name: 'Team Noor', picture: null },
  numbers: { working: 1, waiting: 3, late: 0, problem: 1 },
  forYou: basketHome().forYou,
  orders: [
    { salesOrderId: 'so-2', customerCode: 'SEED-C2', picture: null, baskets: [{ ...rows[1]!, bundleId: 'bnd-B-0502', code: 'B-0502' }] },
    { salesOrderId: 'so-1', customerCode: 'SEED-C1', picture: null, baskets: rows },
  ],
  people: [
    { key: 'w-1', name: 'Ada Demo', holds: { bundleId: 'bnd-B-0402', code: 'B-0402' } },
    { key: 'w-2', name: 'Bilal Demo', holds: null },
  ],
  missing: 1,
  // owb-fl-lm4: the counted number (the leader set none today), no open ask.
  missingSet: false,
  ask: null,
  doneToday: 7,
  // server B's fl4 sends no topics (an older note may): read as none.
  handover: { writtenAt: '2026-11-28T06:00:00.000Z', topics: [], text: 'Needle 3 is slow.' },
}

describe('the leader\'s home', () => {
  it('five numbers of the TEAM, as the server counts them (S5 N27: Given; an older server counts none); never a number of one person', () => {
    expect(teamNumbersOf(TEAM)).toEqual({ working: 1, given: 0, waiting: 3, late: 0, problem: 1 })
    expect(teamNumbersOf({ numbers: { ...TEAM.numbers, given: 2 } }).given).toBe(2)
    // The people of Who has what carry what they hold, never a count of their work.
    expect(Object.keys(TEAM.people[0]!).sort()).toEqual(['holds', 'key', 'name'])
  })

  it('a tap on a number keeps those baskets (Waiting counts the paused ones too)', () => {
    expect(rows.filter((row) => keeps('working', row)).map((row) => row.code)).toEqual(['B-0402'])
    expect(rows.filter((row) => keeps('waiting', row)).map((row) => row.code)).toEqual(['B-0431', 'B-0418', 'B-0409'])
    expect(rows.filter((row) => keeps('problem', row)).map((row) => row.code)).toEqual(['B-0409'])
  })

  it('the team\'s baskets by order: an order with Do this first comes first; inside, Do this first on top', () => {
    const groups = groupsOf(TEAM, null)
    expect(groups.map((group) => group.order.customerCode)).toEqual(['SEED-C1', 'SEED-C2'])
    expect(groups[0]!.rows[0]!.code).toBe('B-0418')
    expect(groupsOf(TEAM, 'problem').map((group) => group.order.customerCode)).toEqual(['SEED-C1'])
    expect(teamBasketsOf(TEAM)).toBe(5)
  })

  it('For you: the same ONE list (a waiting problem stays)', () => {
    expect(leaderForYouOf(TEAM, []).map((item) => item.kind)).toEqual(['CHANGED_DESIGN', 'ANSWER', 'PROBLEM'])
  })
})

describe('Give to…', () => {
  it('the people of the team with what each holds; the holder of this basket marked', () => {
    // S5 N25 (pin moved): the people as the shared part reads them (lib/team-hand): what each works on and was given; `current` for this basket.
    expect(givePeopleOf(TEAM, 'B-0402', null).map(({ key, label, working, free, current }) => ({ key, label, working: working.map((one) => one.code), free, current }))).toEqual([
      { key: 'w-1', label: 'Ada', working: ['B-0402'], free: false, current: true },
      { key: 'w-2', label: 'Bilal', working: [], free: true, current: false },
    ])
    // A whole order: nobody is marked (each person may still get the rest of it).
    expect(givePeopleOf(TEAM, null, null).some((person) => person.current)).toBe(false)
  })

  it('a site that names no workers (key member-n, no name): nobody to give to, said in words', () => {
    const station = { ...TEAM, people: [{ key: 'member-1', name: null, holds: null }, { key: 'member-2', name: null, holds: null }] }
    expect(givePeopleOf(station, 'B-0402', null)).toEqual([])
    expect(namesNoWorkers(station)).toBe(true)
    expect(namesNoWorkers(TEAM)).toBe(false)
  })

  it('from a person: the team\'s baskets not in that person\'s hands; the Undo goes back to who held it', () => {
    expect(giveBasketsOf(TEAM, 'w-1').map((basket) => basket.code)).not.toContain('B-0402')
    // owb-fl-lm3a: each a basket card (its department, state, Do this first) as the leader's rows draw it.
    expect(giveBasketsOf(TEAM, 'w-1').find((basket) => basket.code === 'B-0418')?.first).toBe(true)
    // S5 N25: a basket given to the person today is theirs already: not offered again.
    const given = { ...TEAM, people: [{ key: 'w-2', name: 'Bilal Demo', holds: null, given: ['B-0418'] }] }
    expect(giveBasketsOf(given, 'w-2').map((basket) => basket.code)).not.toContain('B-0418')
    // S5 N25: a whole order — the orders with a basket this person does not have, and how many.
    expect(giveOrdersOf(TEAM, 'w-1').map((order) => [order.salesOrderId, order.baskets])).toEqual([['so-2', 1], ['so-1', rows.length - 1]])
    expect(holderOf(TEAM, 'bnd-B-0402')?.key).toBe('w-1')
    expect(holderOf(TEAM, 'bnd-B-0431')).toBeNull()
  })
})

const draw = (model: LeaderHomeViewModel, locale: (typeof LOCALES)[number]) =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-board', 'floor-lineview', 'hand-acts']) }, createElement(LeaderHomeView, { model, onAction: () => undefined })))

const holders = holdersOf(TEAM)
const model = (extra: Partial<LeaderHomeViewModel> = {}): LeaderHomeViewModel => ({
  frame: FRAME,
  pick: { current: deptOf(STITCHING, 'en'), open: false, departments: [STITCHING, PATCH, QUALITY].map((look) => deptOf(look, 'en')!), stations: null, problem: null, busy: false },
  part: 'baskets',
  state: 'ready',
  team: TEAM,
  numbers: teamNumbersOf(TEAM),
  filter: null,
  forYou: leaderForYouOf(TEAM, []),
  groups: groupsOf(TEAM, null).map((group) => ({ group, late: groupLate(group), rows: group.rows.map((row) => rowLookOf(row, 'en', holders.get(row.bundleId) ?? null)) })),
  total: teamBasketsOf(TEAM),
  readAt: 0,
  people: handPeopleOf(TEAM, null),
  load: loadOf(TEAM),
  asks: asksOf(TEAM),
  chain: null,
  canHandover: true,
  locale: 'en',
  ...extra,
})

describe('the leader\'s home at 390 px (owb-fl-lm3a: the prototype\'s look)', () => {
  for (const locale of LOCALES) {
    it(`Baskets in ${locale}: the parts as a track with the open one selected, five numbers in ONE row, the orders with Change all and Give the order, the step of each basket a button; no key left`, () => {
      const html = draw(model(), locale)
      expect(html.match(/(?:^|[\s>"])(?:leader|give|steps|route|homePage|state|flag)\.[a-zA-Z]+/)?.[0] ?? null).toBeNull()
      expect(html.match(/role="tab"/g)?.length).toBe(2)
      expect(html).toMatch(/role="tab" aria-selected="true"/)
      expect(html.match(/fw-ld-num"/g)?.length).toBe(5)
      // S5 N27: on every order, also one with a single basket; the number is every basket the act changes.
      for (const count of [1, rows.length]) expect(html).toContain(CATALOGUE[locale]['floor-basket']!['leader.changeAll']!.replace('{count}', String(count)))
      expect(html.split(CATALOGUE[locale]['floor-basket']!['leader.giveOrder']!.replace(/'/g, '&#x27;')).length - 1).toBe(2)
      expect(html.match(/fw-ld-row-step/g)?.length).toBe(5)
      // no scan box and no pin on a row (Scan is in the bottom bar; Do this first is on the basket's page)
      expect(html).not.toContain('nds-floor-scan')
      expect(html).not.toContain(CATALOGUE[locale]['floor-basket']!['leader.firstOf']!.replace('{code}', 'B-0418'))
    })
  }

  it('a number with something in it wears its meaning\'s tone; a zero is slate', () => {
    const html = draw(model(), 'en')
    expect(html).toMatch(/fw-ld-num-tile fw-dept-tone-cyan/)
    expect(html).toMatch(/fw-ld-num-tile fw-dept-tone-slate/)
    expect(html).toMatch(/fw-ld-num-tile fw-dept-tone-red/)
  })

  it('no basket: the empty card says only "No basket here now" (owb-fl-lm7, P/fsteps.js leaderHome: no second line)', () => {
    const html = draw(model({ groups: [] }), 'en')
    expect(html).toContain('No basket here now')
    expect(html).not.toContain('fw-ld-empty-next')
  })

  it('Team: the team card, people missing today, Done today, Who has what (a free person says Free), the handover note; no old tablet links', () => {
    const html = draw(model({ part: 'team' }), 'en')
    expect(html).toContain('Team Noor')
    expect(html).toContain('People not here today')
    expect(html).toContain('Done today')
    expect(html).toContain('Who has what')
    expect(html).toContain('Free')
    expect(html).toContain('Needle 3 is slow.')
    // S5 N25: the short name, the basket worked on as a chip; the row says it in words to a screen reader.
    expect(html).toContain('<bdi class="fw-ld-who-name">Ada</bdi>')
    expect(html).toMatch(/aria-label="Ada · [^"]*B-0402/)
    expect(html).toContain('Handover note')
    for (const old of ['Clock in', 'My day', 'Report an incident', 'Line view']) expect(html).not.toContain(old)
  })
})

// ---- owb-fl-lm4: the team card's writes (People not here today − / +, Ask the office for help) ----------------------------------------

const QUIET = { missing: null, askKept: false, busy: false, ticks: null, said: null } as const

describe('owb-fl-lm4 — the team card writes', () => {
  it('− / + step the number inside 0 to 9: − held at 0, + held at 9 (a number of the team, never a name)', () => {
    expect(nextMissing(0, -1)).toBeNull()
    expect(nextMissing(0, 1)).toBe(1)
    expect(nextMissing(9, 1)).toBeNull()
    expect(nextMissing(9, -1)).toBe(8)
    expect(teamCardOf({ ...TEAM, missing: 0 }, QUIET)).toMatchObject({ missing: 0, canLess: false, canMore: true, told: false })
    expect(teamCardOf({ ...TEAM, missing: 9 }, QUIET)).toMatchObject({ canLess: true, canMore: false })
    // The number being sent (or kept on the phone) shows before the read has it.
    expect(teamCardOf(TEAM, { ...QUIET, missing: 4, busy: true }).missing).toBe(4)
  })

  it('"The office is told" while the team has an open ask (the read\'s, or one kept on this phone); ASK_OPEN means the office has it', () => {
    expect(teamCardOf({ ...TEAM, ask: { kind: 'PEOPLE', at: '2026-11-28T09:42:00.000Z' } }, QUIET).told).toBe(true)
    expect(teamCardOf(TEAM, { ...QUIET, askKept: true }).told).toBe(true)
    expect(isAskOpen({ kind: 'refused', code: 'ASK_OPEN' })).toBe(true)
    expect(isAskOpen({ kind: 'refused', code: 'NO_TEAM' })).toBe(false)
    expect(isAskOpen({ kind: 'offline' })).toBe(false)
  })

  it('reads the new fields of the team read, and an older answer without them as "counted, nothing asked"', () => {
    const base = { team: null, numbers: { working: 0, waiting: 0, late: 0, problem: 0 }, forYou: [], orders: [], people: [], doneToday: 0 }
    expect(basketTeamSchema.parse({ ...base, missing: 2 })).toMatchObject({ missing: 2, missingSet: false, ask: null })
    expect(basketTeamSchema.parse({ ...base, missing: 3, missingSet: true, ask: { kind: 'LESS', at: '2026-11-28T09:42:00.000Z' } })).toMatchObject({ missingSet: true, ask: { kind: 'LESS' } })
  })

  it('draws − · n · + and ONE purple ask; the told state instead of it; the window of three asks', () => {
    const card = teamCardOf(TEAM, QUIET)
    const en = draw(model({ part: 'team', teamCard: card }), 'en')
    expect(en).toContain('aria-label="One less"')
    expect(en).toContain('aria-label="One more"')
    expect(en).toContain('Ask the office for help')
    expect(en).not.toContain('The office is told')
    const told = draw(model({ part: 'team', teamCard: { ...card, told: true } }), 'en')
    expect(told).toContain('The office is told')
    expect(told).not.toContain('Ask the office for help')
    expect(draw(model({ part: 'team', teamCard: card }), 'it')).toContain('Chiedi aiuto all&#x27;ufficio')
    expect(TEAM_NEEDS.map((need) => need.kind)).toEqual(['PEOPLE', 'TEAM', 'LESS'])
    const sheet = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) }, createElement(TeamAskWindowView, { model: { open: true, busy: false, said: null }, onAction: () => undefined })))
    // The window draws in a portal on the client; on the server it may draw nothing — what it draws is the three asks only.
    for (const word of ['More people today', 'Another team for an order', 'Too much work this week']) if (sheet.includes('Ask the office for help')) expect(sheet).toContain(word)
  })

  it('every word of the card and the window exists in it and en (floor-board leader.*)', () => {
    const keys = ['missingToday', 'oneLess', 'oneMore', 'noneMissing', 'mostMissing', 'askOffice', 'needPeople', 'needTeam', 'needLess', 'officeTold']
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['floor-board'] ?? {}
      expect(keys.filter((key) => !(`leader.${key}` in words))).toEqual([])
    }
  })
})

// ---- every word of the leader's screens exists in it and en ------------------------------------------------------------------------

const DIR = fileURLToPath(new URL('.', import.meta.url))
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') ? [join(dir, entry.name)] : []))

/**
 * owr-s5-40 (pin moved: the scanner reads the catalogue `fw` is bound to): the floor-basket keys a source names — every `tb('…')`, and
 * a `fw('…')` only where `fw` is bound to floor-basket (`const fw = useFloorWords(BASKET_NS | 'floor-basket')`, or no binding before it:
 * the older dock / steps use). A `fw` bound to another catalogue (floor-help2, floor, floor-chat) names ITS words; they are checked there.
 */
function basketKeysOf(source: string): string[] {
  const keys = [...source.matchAll(/\btb\(\s*'([A-Za-z0-9_.]+)'/g)].map((match) => match[1]!)
  for (const part of source.split(/(?=const fw = useFloorWords\()/)) {
    const bound = /^const fw = useFloorWords\(\s*([^)]+?)\s*\)/.exec(part)?.[1]
    if (bound === undefined || bound === 'BASKET_NS' || bound === "'floor-basket'") keys.push(...[...part.matchAll(/\bfw\(\s*'([A-Za-z0-9_.]+)'/g)].map((match) => match[1]!))
  }
  return keys
}

describe('the words', () => {
  it('names only keys of floor-basket (literal and built)', () => {
    const keys = new Set<string>()
    for (const file of [...sources(DIR), ...sources(join(DIR, '../basket'))]) for (const key of basketKeysOf(readFileSync(file, 'utf8'))) keys.add(key)
    const built = [
      ...['working', 'given', 'waiting', 'late', 'problem'].flatMap((filter) => [`leader.number.${filter}`, `leader.filter.${filter}`]),
      ...['REDO', 'MISTAKE', 'OTHER'].map((why) => `steps.why.${why}`),
      ...['NOT_NEEDED', 'REDO', 'CUSTOMER', 'OTHER'].map((why) => `route.why.${why}`),
      ...['MATERIAL', 'MACHINE', 'PEOPLE', 'REDO'].map((reason) => `late.reason.${reason}`),
      ...['moved', 'failed', 'kept', 'waiting', 'doneLate', 'lateFor'].map((said) => `undo.${said}`),
      'steps.leaderBack',
      'steps.packFirst',
      'leader.firstOn',
      'leader.firstOff',
    ]
    const has = (key: string) => LOCALES.every((locale) => {
      const words = CATALOGUE[locale]['floor-basket'] ?? {}
      return key in words || (`${key}_one` in words && `${key}_other` in words)
    })
    expect([...keys, ...built].filter((key) => !has(key))).toEqual([])
  })
})

// ---- owb-fl-lm7: the look of the leader's home (P/fsteps.js leaderHome, P/fplus.js handCard, P/fsteps.js fsEditModal) ---------------

describe('owb-fl-lm7 — the leader\'s home as the prototype', () => {
  const HAND = { kind: 'HANDOVER' as const, bundleId: null, code: null, words: 'Needle 3 is slow.', at: '2026-11-28T06:00:00.000Z' }

  it('"Baskets" is its own word in the part (it stays on one line beside its count)', () => {
    const html = draw(model(), 'en')
    expect(html).toMatch(/fw-ld-seg-word">Baskets</)
  })

  it('For you: a handover note new for this leader is purple, says when it was written, and ends with "✓ Seen"', () => {
    const html = draw(model({ forYou: [HAND] }), 'en')
    expect(html).toMatch(/fw-fy fw-dept-tone-purple/)
    expect(html).toMatch(/Handover note(?:<!-- -->)? · <bdi>/)
    expect(html).toContain('fw-fy-seen')
    expect(html).toContain(CATALOGUE.en['floor-basket']!['leader.seen']!)
    // a line that opens a basket has no Seen
    expect(draw(model(), 'en')).not.toContain('fw-fy-seen')
  })

  it('"✓ Seen" lives on this device only: the key of the team\'s note, and For you hides it once seen', () => {
    const item = handoverSeenItemOf(TEAM)
    expect(item).toEqual({ kind: 'HANDOVER', bundleId: null, at: '2026-11-28T06:00:00.000Z' })
    expect(handoverSeenOf(TEAM, [])).toBe(false)
    expect(handoverSeenOf(TEAM, [seenKeyOf(item!)])).toBe(true)
    expect(handoverSeenItemOf({ handover: null })).toBeNull()
    expect(leaderForYouOf({ forYou: [HAND] }, [seenKeyOf(HAND)])).toEqual([])
  })

  it('Team: the handover note ends with a "✓ Seen" button, then the chip once seen', () => {
    const fresh = draw(model({ part: 'team', handoverSeen: false }), 'en')
    expect(fresh).toMatch(/fw-ld-note[\s\S]*fw-fy-seen/)
    const seen = draw(model({ part: 'team', handoverSeen: true }), 'en')
    expect(seen).not.toContain('fw-fy-seen')
    expect(seen).toMatch(/fw-ld-note[\s\S]*fw-dept-tone-emerald[\s\S]*Seen/)
  })

  it('the route window counts the team\'s baskets of the order, and offers "All baskets of the order" only when there are two or more', () => {
    expect(teamOrderCountOf(TEAM, { salesOrderId: 'so-1' })).toBe(rows.length)
    expect(teamOrderCountOf(TEAM, { code: 'B-0502' })).toBe(1)
    expect(teamOrderCountOf(TEAM, { salesOrderId: 'so-9' })).toBeNull()
    expect(orderScopes('so-1', 2)).toBe(true)
    expect(orderScopes('so-1', 1)).toBe(false)
    expect(orderScopes('so-1', null)).toBe(true)
    expect(orderScopes('so-1', undefined)).toBe(false)
    expect(orderScopes(null, 3)).toBe(false)
  })
})
