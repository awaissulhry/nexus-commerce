import { describe, expect, it } from 'vitest'
import { askedOf, asksCount, backOf, backParts, backSaid, doneTitle, DROP_SAYS, fileSays, goesCount, goesNow, goesWords, linesOf, noteWords, resultOf, savedOnly, sentLine, tooMuch, valueWords, warningsOf, whatWords, type SentRow, type WireJob, type WireLook, type WireRow } from './look'

const row = (rowIndex: number, p: Partial<WireRow> & { d?: Array<[string, string, string]> }): WireRow => ({ rowIndex, entity: 'Keyword', operation: 'Update', label: 'test jacket', status: 'UPDATE', ...p, diffs: (p.d ?? []).map(([field, current, next]) => ({ field, current, next })) })
const look = (rows: WireRow[], p: Partial<WireLook> = {}): WireLook => {
  const of = (s: string) => rows.filter((r) => r.status === s).length
  return { planToken: 't', counts: { total: rows.length, create: of('CREATE'), update: of('UPDATE'), archive: of('ARCHIVE'), unchanged: of('UNCHANGED'), conflict: of('CONFLICT'), unresolved: of('UNRESOLVED'), unsupported: of('UNSUPPORTED'), errorRows: 0 }, blastRadius: { archives: 0, pauses: 0, bidChanges: 0, largeBidChanges: 0 }, rows, leaving: [], campaignPauses: 0, budgets: [], money: Object.fromEntries(rows.map((r) => [r.rowIndex, 'EUR'])), ...p }
}
const one = (r: WireRow, p: Partial<WireLook> = {}) => linesOf(look([r], p))[0]!
const UP = 'Dynamic bids \u2013 up and down', DOWN = 'Dynamic bids \u2013 down only', NONE = new Set<number>()

describe('a file that is not taken', () => {
  it('says what to do, without the words of the program', () => {
    const says = ['That is not an .xlsx file (its first bytes are not a ZIP header). CSV support is a separate path.', '.xlsm is accepted for reading elsewhere but not for round-trip upload — macros cannot be preserved.', 'File exceeds the 50 MB upload limit. Split it by campaign type or date range.', 'File has more than 100000 rows. Split it by campaign type or date range.', 'File has 120000 rows on "A"; the limit is 100000. Split it by campaign type or date range.', 'This does not look like a bulksheet: no "Entity" column. Found: x. Download a fresh template and edit that.', 'No data sheet found. Expected a sheet of bulksheet rows alongside README/Dictionary.', 'Refused: ZIP64 archives are not accepted.', 'Validation failed: undefined is not a function'].map(fileSays)
    for (const s of says) expect(s).not.toMatch(/ZIP|CSV|bulksheet|round-trip|README|template|undefined|Refused/)
    expect(says.map((s) => s.split('.')[0])).toEqual(['This is not a file of Excel', 'A file with macros (', 'The file is over 50 MB', 'The file has too many lines: 100,000 at most', 'The file has too many lines: 100,000 at most', 'This is not the file that Nexus made', 'This is not the file that Nexus made', 'Nexus cannot read this file', 'Nexus cannot read this file'])
    expect(fileSays('Another reason')).toBe('Another reason')
    expect([DROP_SAYS.unsupported(), DROP_SAYS.tooLarge()]).toEqual(['This is not an .xlsx file. Open it in Excel, choose “Save as”, keep it as a new .xlsx file, and upload that one.', 'The file is over 50 MB. Download less at once, for example one market.'])
  })
})

describe('a line in plain words', () => {
  it('a bid ten times higher asks for the comma; a budget says more or less money', () => {
    expect(one(row(34, { d: [['Bid', '0.45', '4.50']] }))).toMatchObject({ row: 34, name: 'test jacket', goes: 'goes', flags: ['big'], says: '10 times higher. A wrong comma?', changes: [{ words: 'Bid', now: '€0.45', next: '€4.50', big: true }] })
    expect(one(row(2, { d: [['Bid', '0.52', '0.21']] })).says).toBe('60% lower')
    expect(one(row(4, { entity: 'Campaign', d: [['Daily budget', '7.00', '9.00']] }))).toMatchObject({ flags: ['money'], says: 'More money', changes: [{ words: 'Budget a day', next: '€9.00' }] })
  })
  it('money is in the money of its market; an unknown market gets no sign', () => {
    expect(one(row(2, { d: [['Bid', '0.45', '0.50']] }), { money: { 2: 'GBP' } }).changes[0]!.next).toBe('£0.50'); expect(one(row(2, { d: [['Bid', '0.45', '0.50']] }), { money: {} }).changes[0]!.next).toBe('0.50')
    expect(valueWords('State', 'enabled')).toBe('On'); expect(valueWords('Bid', '')).toBe('–')
  })
  it('archive is for ever, a pause of a campaign has a better way', () => {
    expect(one(row(77, { status: 'ARCHIVE', operation: 'Archive', d: [['State', 'enabled', 'archived']] }))).toMatchObject({ flags: ['arch'], says: 'For ever', changes: [{ words: 'Keyword', now: 'On', next: 'Archived' }] })
    expect(one(row(9, { entity: 'Campaign', d: [['State', 'enabled', 'paused']] })).says).toBe('Stops the ads. Better: let it sleep')
  })
  it('new things say what they are; a file makes no campaign, and no places', () => {
    expect(one(row(201, { status: 'CREATE', operation: 'Create', entity: 'Negative keyword', label: 'kids', d: [['Keyword text', '', 'kids'], ['Match type', '', 'Negative exact'], ['State', '', 'enabled']] }))).toMatchObject({ name: 'kids', goes: 'goes', changes: [{ words: 'New blocked word', now: '–', next: 'Exact' }] })
    expect(one(row(3, { status: 'CREATE', operation: 'Create', d: [['Match type', '', 'Broad'], ['Bid', '', '0.40'], ['State', '', 'paused']] })).changes[0]!.next).toBe('Broad, €0.40, Paused')
    expect(one(row(412, { status: 'UNSUPPORTED', operation: 'Create', entity: 'Campaign' }))).toMatchObject({ goes: 'skip', says: 'A file cannot make a campaign. Use “New campaign”' })
    expect(one(row(390, { status: 'UNSUPPORTED', entity: 'Bidding adjustment' })).says).toMatch(/Places by a file are planned/)
    expect(one(row(391, { status: 'UNSUPPORTED', entity: 'Portfolio' })).says).toBe('Portfolios by a file are planned. Change them in the Ad Manager')
    expect(one(row(5, { status: 'UNRESOLVED' })).says).toMatch(/Not found in Nexus/)
  })
  it('changed at Amazon since: the value of now is said', () => expect(one(row(32, { status: 'CONFLICT', d: [['Bid', '0.45', '0.44']] }))).toMatchObject({ goes: 'moved', says: 'At Amazon it is €0.45 now' }))
})

describe('a campaign leaves "down only" only with its own yes', () => {
  const r = row(12, { entity: 'Campaign', label: 'Alfa', d: [['Bidding strategy', DOWN, UP], ['Daily budget', '8.00', '9.00']] }), l = look([r, row(13, { d: [['Bid', '0.40', '0.45']] })], { leaving: [{ rowIndex: 12, label: 'Alfa', from: DOWN, to: UP }] }), [line] = linesOf(l)
  it('nobody said yes yet: it stays, and the count says so', () => { expect(goesCount(l, 'skip', NONE)).toBe(1); expect(goesNow(line!, 'skip', NONE)).toBe(false); expect(goesWords(line!, 'skip', NONE).words).toBe('Needs your yes'); expect(line!.changes[0]).toMatchObject({ words: 'Bidding type', now: 'Down only', next: 'Up and down' }) })
  it('with the yes it goes, and still says what it is', () => { const yes = new Set([12]); expect(goesCount(l, 'skip', yes)).toBe(2); expect(goesNow(line!, 'skip', yes)).toBe(true); expect(goesWords(line!, 'skip', yes)).toEqual({ words: 'Goes, not down only', tone: 'warning' }) })
  it('when it also changed at Amazon, it needs both', () => {
    const c = look([{ ...r, status: 'CONFLICT' }], { leaving: [{ rowIndex: 12, label: 'Alfa', from: DOWN, to: UP }] }), [x] = linesOf(c), yes = new Set([12])
    expect([goesCount(c, 'skip', NONE), goesCount(c, 'skip', yes), goesCount(c, 'mine', NONE), goesCount(c, 'mine', yes)]).toEqual([0, 0, 0, 1])
    expect([goesNow(x!, 'skip', yes), goesNow(x!, 'mine', NONE), goesNow(x!, 'mine', yes)]).toEqual([false, false, true])
  })
})

describe('the numbers and the yellow box', () => {
  const l = look([row(2, { d: [['Bid', '1', '2']] }), row(3, { status: 'CONFLICT', d: [['Bid', '1', '2']] }), row(4, { status: 'UNRESOLVED' })], { blastRadius: { archives: 2, pauses: 3, bidChanges: 20, largeBidChanges: 1 }, campaignPauses: 1, budgets: [{ currency: 'EUR', fromCents: 6800, toCents: 7900, campaigns: 5 }, { currency: 'GBP', fromCents: 1000, toCents: 1000, campaigns: 2 }, { currency: null, fromCents: 1, toCents: 2, campaigns: 1 }] })
  it('counts the lines', () => { expect(asksCount(l)).toBe(3); expect(goesCount(l, 'skip', NONE)).toBe(1); expect(goesCount(l, 'mine', NONE)).toBe(2); expect(whatWords(l)).toEqual({ value: '20 bids', hint: '8 budgets, 3 pauses, 2 archives' }) })
  it('says each thing once, one sum for each money', () => expect(warningsOf({ ...l, counts: { ...l.counts, errorRows: 1 } }).map((w) => w.words)).toEqual([
    '1 bid moves more than 50%. A wrong comma?', '1 campaign would be paused. Better: very low bids. Starting again can take an hour.', '2 ad groups, keywords or products would be paused.', '2 lines archive something for ever. It cannot come back.',
    'All budgets together: €68.00 → €79.00 a day, €11.00 more (+16%), in 5 campaigns.', 'All budgets together: £10.00 → £10.00 a day, in 2 campaigns.', '1 campaign gets another budget, in a market whose money Nexus does not know.', '1 line is skipped: each says why.', '1 line has a mistake and is not sent. The checked file shows the cell in red.',
  ]))
  it('lines without the hidden column of Nexus: one line says what that means', () => expect(warningsOf(look([row(2, { d: [['Bid', '1', '2']] })], { noBaseline: 1 })).map((w) => w.words)).toContainEqual(expect.stringMatching(/^1 line has no hidden column of Nexus.*goes over it/)))
  it('the second question says what is a lot, also a limit this page does not know', () => expect(tooMuch([{ metric: 'archives', value: 250, limit: 200, message: 'x' }, { metric: 'new', value: 1, limit: 0, message: 'Words of the server.' }])).toEqual(['250 things are archived for ever. More than 200 at once is a lot.', 'Words of the server.']))
})

describe('after the send', () => {
  const sent = (rowIndex: number, p: Partial<SentRow>): SentRow => ({ rowIndex, status: 'SUCCESS', errorMessage: null, before: { Bid: '0.72' }, after: { Bid: '0.61' }, went: { state: 'arrived' }, entity: 'Keyword', operation: 'Update', values: { 'Keyword text': 'test jacket' }, ...p })
  it('each line says what became of it', () => {
    expect(sentLine(sent(31, {}), 'GBP').changes).toMatchObject([{ now: '£0.72', next: '£0.61' }])
    expect(sentLine(sent(31, {}))).toMatchObject({ row: 31, name: 'test jacket', words: 'Arrived', tone: 'positive', says: '', changes: [{ words: 'Bid', now: '0.72', next: '0.61' }] })
    expect(sentLine(sent(1, { went: { state: 'made', why: 'It is your normal bid now' } }))).toMatchObject({ words: 'Saved', tone: 'positive', says: 'It is your normal bid now' }); expect(sentLine(sent(1, { operation: 'Create', went: { state: 'made' } })).words).toBe('Made')
    expect(sentLine(sent(1, { went: { state: 'refused', why: 'too low' } }))).toMatchObject({ words: 'Refused', says: 'too low' }); expect(sentLine(sent(1, { went: null })).words).toBe('Sent')
    expect(sentLine(sent(1, { status: 'FAILED', before: null, after: null, went: null, errorMessage: 'Bid is no number' }))).toMatchObject({ words: 'Not sent', tone: 'danger', says: 'Bid is no number', changes: [] })
    expect(sentLine(sent(1, { after: { State: 'archived' } })).says).toBe('For ever')
  })
  it('what goes back, what is archived because it was new, what is gone', () => expect(backParts([sent(1, {}), sent(2, { operation: 'Create' }), sent(3, { after: { State: 'archived' } }), sent(4, { status: 'FAILED' }), sent(5, { went: { state: 'stopped' } })])).toEqual({ back: 1, made: 1, ever: 1, woken: 0 }))
  it('only what the file itself paused starts again', () => expect(backParts([sent(1, { before: { State: 'enabled' }, after: { State: 'paused' } }), sent(2, { before: { Bid: '0.5' }, after: { Bid: '0.6' } })])).toMatchObject({ back: 2, woken: 1 }))
  it('what went back, what somebody changed since, what failed', () => {
    expect(backSaid({ reversed: 2 })).toBe('2 changes went back'); expect(backSaid({ reversed: 1, changedSince: 1, failed: 3 })).toBe('1 change went back. 1 stays: somebody changed it since. 3 could not go back')
    expect(backSaid({ changedSince: 2, reason: 'Changed since: now 0.70.' })).toBe('Nothing went back. 2 stay: somebody changed them since'); expect(backSaid({ reason: 'It is too late' })).toBe('It is too late'); expect(backSaid({})).toBe('Nothing went back')
  })
  const at = Date.parse('2026-12-24T12:00:00Z'), job = (p: Partial<WireJob>): WireJob => ({ id: 'j', filename: 'x.xlsx', status: 'COMPLETED', totalRows: 9, successRows: 4, failedRows: 0, skippedRows: 0, errorSummary: null, createdAt: '2026-12-24T10:00:00Z', completedAt: '2026-12-24T10:00:00Z', way: { waits: 0, arrived: 4, refused: 0, stopped: 0, made: 0, back: 0 }, ...p })
  const way = (p: object) => ({ waits: 0, arrived: 0, refused: 0, stopped: 0, made: 0, back: 0, ...p })
  it('over the file: "Sent" only for what was sent, not for a bid that was in force already', () => {
    const made = { went: { state: 'made' as const } }, rows = [sent(1, made), sent(2, made), sent(3, { ...made, operation: 'Create' }), sent(4, {})]; expect(savedOnly(rows)).toBe(2)
    const title = (w: object, saved: number, n = 4) => doneTitle(job({ successRows: n, way: way(w) }), saved)
    expect([title({ arrived: 4 }, 0), title({ arrived: 1, made: 3 }, 2), title({ made: 1 }, 1, 1), title({ waits: 1, made: 3 }, 2), title({ stopped: 4 }, 0), title({ back: 4 }, 0), title({}, 0, 0)])
      .toEqual(['Sent: 4 changes', 'Sent: 2 changes, 2 only saved', 'Saved: 1 change', '1 change waits', 'Stopped. Nothing was sent', 'Taken back', 'Nothing was sent'])
  })
  it('take back: for a day, not while it waits, not when nothing went', () => {
    expect(backOf(job({}), at)).toEqual({ until: Date.parse('2026-12-25T10:00:00Z') }); expect(backOf(job({}), at + 90_000_000)).toEqual({ why: 'Only for 24 hours' })
    expect(backOf(job({ successRows: 0 }), at)).toHaveProperty('why'); expect(backOf(job({ status: 'ROLLED_BACK' }), at)).toHaveProperty('why'); expect(backOf(job({ way: way({ waits: 2 }) }), at)).toHaveProperty('why'); expect(backOf(job({ way: way({ stopped: 4 }) }), at)).toHaveProperty('why')
  })
  it.each([
    [{}, 'All arrived'], [{ failedRows: 2 }, '4 of 6 arrived'], [{ way: way({ arrived: 3, refused: 1 }) }, '3 of 4 arrived'], [{ way: way({ waits: 4 }) }, '4 wait'], [{ way: way({ stopped: 4 }) }, 'Stopped'], [{ way: way({ back: 4 }) }, 'Taken back'], [{ way: way({ made: 4 }) }, 'All done'], [{ way: way({ back: 2, arrived: 2 }) }, 'Partly taken back'],
    [{ way: null }, 'All sent'], [{ successRows: 0, way: null }, 'Nothing to change'], [{ successRows: 0, failedRows: 3, way: null }, 'Nothing sent'], [{ status: 'PENDING_PREVIEW' }, 'Not sent yet'], [{ status: 'FAILED' }, 'Not a file Nexus can read'], [{ status: 'ROLLED_BACK' }, 'Taken back'],
    // Stopped in the middle, and sent again: never "all" while lines were not sent.
    [{ open: 2 }, '4 of 6 arrived'], [{ open: 2, way: way({ waits: 4 }) }, '4 of 6 wait'], [{ open: 2, way: null }, '4 of 6 sent'], [{ successRows: 0, open: 3, way: null }, 'Nothing sent'],
  ] as Array<[Partial<WireJob>, string]>)('the result of a file: %j', (p, words) => expect(resultOf(job(p)).words).toBe(words))
})

describe('what Nexus noticed while it read the file', () => {
  it('says nothing about its own sheets, and nothing twice', () => expect(noteWords('1 row(s) with errors · README sheet not read — README is generated documentation, not input. · Dictionary sheet not read — Dictionary is generated documentation, not input. · _meta sheet not read — Hidden export metadata, not input.')).toBeNull())
  it('says what was left out, in plain words', () => expect(noteWords('2 row(s) with errors · ignored unknown columns: My note, Colour · Shelf sheet not read — why · issue list capped at 5000')).toBe('Nexus does not know these columns and did not read them: My note, Colour. Nexus did not read the sheet “Shelf”. Only the first 5,000 mistakes are listed.'))
  it('a file that waits says how many lines ask for something', () => {
    const j = { id: 'a', filename: 'a.xlsx', status: 'PENDING_PREVIEW', totalRows: 900, successRows: 0, failedRows: 1, skippedRows: 894, errorSummary: null, createdAt: '2026-01-02T10:00:00Z', completedAt: null, way: null, open: 0, by: null }
    expect(askedOf({ ...j, planSummary: { counts: { total: 5, errorRows: 1 } } })).toBe(6); expect(askedOf({ ...j, status: 'FAILED_PARTIAL', successRows: 3, open: 2, planSummary: { counts: { total: 5, errorRows: 1 } } })).toBe(6)
  })
})
