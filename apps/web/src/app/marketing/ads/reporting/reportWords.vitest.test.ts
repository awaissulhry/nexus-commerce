/** The reports in words. Every number, name and day is made up. */
import { describe, expect, it } from 'vitest'
import type { ReportingCoverage } from './coverage'
import type { SavedReport } from './saved-api'
import type { Schedule } from './schedules-api'
import { notMade, ofEbay, reportSaid, columnSaid, dateSaid, fileReport, fileSaid, leftOutSaid, notWholeSaid, linesSaid, oneOf, staleSaid, sumSaid, versionSaid, mailState, mineOf, namelessSaid, unsureSaid, nextMail, planTitle, reportRows, romeNow, spanWords, valueSaid, planOf } from './reportWords'

const day = (rows: number, lag: number, over = {}) => ({ rows, firstDay: '2026-09-01', lastDay: '2026-12-24', days: 115, spanDays: 115, lagDays: lag, byMarket: rows ? [{ marketplace: 'IT', rows, firstDay: null, lastDay: null, days: 115, lagDays: lag }, { marketplace: 'DE', rows, firstDay: null, lastDay: null, days: 115, lagDays: lag + 6 }] : [], ...over })
const coverage = (reports: Record<string, unknown>, enabled = 5): ReportingCoverage => ({ asOf: '', reports, campaigns: [{ adProduct: 'SPONSORED_PRODUCTS', enabled, paused: 2, other: 0 }], ebayEconomicsStatus: [{ status: 'MISSING_COGS', rows: 12 }], pipeline: { reportJobs: [{ status: 'DONE', jobs: 7, rowsIngested: 1 }], reportTypes: [], exportJobFailures: 0, dataKioskJobs: 0 }, warnings: [] }) as unknown as ReportingCoverage
const row = (c: ReportingCoverage | null, id: string) => reportRows(c).find((r) => r.id === id)!

describe('why a report has what it has', () => {
  it('a late market is named; nothing that runs is no mistake; a missing cost blocks', () => {
    const c = coverage({ 'search-term': day(10, 1), placement: day(0, 0), 'ebay-economics': day(12, 0) })
    expect([row(c, 'search-term').word, row(c, 'search-term').why]).toEqual(['Partly there', 'Germany is 7 days behind'])
    expect(row(c, 'search-term').byMarket).toBe('Germany 7 days ago, Italy yesterday')
    expect([row(coverage({ placement: day(0, 0) }, 0), 'placement').word, row(coverage({ placement: day(0, 0) }, 0), 'placement').why]).toEqual(['Nothing runs', 'All 2 campaigns are paused'])
    expect([row(c, 'ebay-economics').word, row(c, 'ebay-economics').why, row(c, 'ebay-economics').href]).toEqual(['Blocked', '12 listings have no product cost', null])
    expect([row(c, 'ad-group').word, row(c, 'ad-group').rows]).toEqual(['Not asked yet', null])
    expect([row(null, 'campaign').word, row(c, 'coverage').href, row(c, 'pipeline').rows]).toEqual(['Reading…', '/marketing/ads/analytics', 7])
  })
  it('the days it has', () => { expect([spanWords('2025-07-01', '2026-12-24', 1, 2026), spanWords('2026-12-13', '2026-12-13', 12, 2026), spanWords(null, null, null)]).toEqual(['1 Jul 2025 to yesterday', '13 Dec', null]) })
})
describe('the columns', () => {
  it('our words, and the middle and best brands of a brand number', () => {
    expect([columnSaid({ id: 'impressions', label: 'Impressions' }), columnSaid({ id: 'addToCartsMedian', label: 'x' }), columnSaid({ id: 'sales14d', label: '14-day sales' })]).toEqual(['Views', 'Put in the cart, middle brand', '14-day sales'])
  })
  it('money in its own currency, a share as percent, points as points; nothing is said, not drawn as 0', () => {
    expect([valueSaid(12.5, { id: 'cost', format: 'money' }, 'GBP'), valueSaid(0.253, { id: 'acos', format: 'pct' }, 'EUR'), valueSaid(null, { id: 'acos', format: 'pct' }, 'EUR'), valueSaid(0.72, { id: 'salesIndex', format: 'ratio' }, 'EUR'), valueSaid(null, { id: 'clicks', format: 'int' }, 'EUR')]).toEqual(['£12.50', '25.3%', 'No sale', '72', 'None'])
    expect([valueSaid('SPONSORED_BRANDS', { id: 'adProduct', format: 'text' }, 'EUR'), valueSaid('Detail Page on-Amazon', { id: 'placement', format: 'text' }, 'EUR'), valueSaid('/Categorie/Moto/Guanti', { id: 'categoryNodeName', format: 'text' }, 'EUR')]).toEqual(['Brand ads', 'Product pages', 'Moto › Guanti'])
  })
})
describe('mails', () => {
  const week = { frequency: 'weekly', hourLocal: 8, dayOfWeek: 1, dayOfMonth: null }, FRIDAY = new Date('2026-12-25T10:00:00Z')
  it('the clock of Rome decides, not the one of the browser', () => { expect([romeNow(new Date('2026-12-24T23:30:00Z')), romeNow(FRIDAY).weekday]).toEqual([{ day: '2026-12-25', weekday: 5, hour: 0 }, 5]) })
  it('the next one', () => {
    expect([nextMail(week, FRIDAY), nextMail({ ...week, dayOfWeek: 5 }, FRIDAY), nextMail({ ...week, dayOfWeek: 5, hourLocal: 20 }, FRIDAY), nextMail({ ...week, frequency: 'monthly', dayOfMonth: 1 }, FRIDAY), nextMail({ ...week, frequency: 'daily' }, FRIDAY)]).toEqual(['2026-12-28', '2027-01-01', '2026-12-25', '2027-01-01', '2026-12-26'])
    expect([planTitle(week), planTitle({ ...week, frequency: 'monthly', dayOfMonth: 2 }), dateSaid('2026-12-28')]).toEqual(['Every Monday at 08:00', 'On the 2nd of each month at 08:00', 'Mon 28 Dec'])
  })
  it('a report with two mails has two lines: no mail goes out that nobody sees', () => {
    const r = (id: string) => ({ id, name: id }) as SavedReport, m = (id: string, savedReportId: string) => ({ id, savedReportId }) as Schedule
    expect(mineOf([r('a'), r('b')], [m('1', 'a'), m('2', 'a')]).map((x) => [x.id, x.mail?.id ?? null])).toEqual([['a', '1'], ['a:2', '2'], ['b', null]])
  })
  it('the four aims of an automatic campaign have words, a search keeps its own', () => { expect(['QUERY_HIGH_REL_MATCHES', 'ASIN_ACCESSORY_RELATED', 'garden lamp'].map((v) => valueSaid(v, { id: 'targetingText', format: 'text' }, 'EUR'))).toEqual(['Close match', 'Products bought with it', 'garden lamp']) })
  it('days that were missing in a mail, and a file that is no report, in words of a person', () => {
    expect(staleSaid('IT is 4 days behind the end of this window; DE is 4 days behind the end of this window; FR is 6 days behind the end of this window')).toBe('Italy and Germany: the last 4 days were missing. France: the last 6 days were missing')
    expect([staleSaid('something else'), fileSaid('Not an Amazon unified-report export — missing Date range, Clicks'), fileSaid('Bad line')]).toEqual(['something else', 'It is not the report “Unified” of the ads console. These columns are missing: Date range, Clicks.', 'Bad line'])
  })
  it('what a version changed has no name of the program in it', () => {
    const v = (n: string | null, at = 2) => versionSaid(n, at)
    expect([v(null, 1), v(null), v('Created', 1), v('Restored from v3'), v('Saved with no changes')]).toEqual(['First version', '–', 'First version', 'Back to version 3', 'Nothing changed'])
    expect(v('renamed "Lamps" → "Lamps, Italy"; window any→any became 2026-12-01→2026-12-07; markets: added IT, DE; removed FR; ad products: added SPONSORED_BRANDS; columns: removed acos; search cleared; sort default → cost desc'))
      .toBe('New name: “Lamps, Italy”, Days: 1 Dec to 7 Dec, Markets: with Italy and Germany, without France, Kinds of ad: with Brand ads, Columns: without ACoS, No search, Sorted by Spend')
    expect(v('something new')).toBe('something new')
  })
  it('made and not sent is not "sent"', () => { expect(['SENT', 'DRY_RUN', 'FAILED', null].map(mailState)).toEqual(['Sent', 'Mails are off', 'Not sent', null]) })
})

describe('the mail of a saved report', () => {
  const mail = { id: 'm1', savedReportId: 'r1' }
  it('🔴 a mail that is not read yet is not "no mail": a Save would write a new plan over it', () => {
    expect([planOf('r1', null, false), planOf(null, null, true)]).toEqual([undefined, undefined])
    expect([planOf('r1', [mail], false), planOf('r2', [mail], false), planOf(null, null, false)]).toEqual([mail, null, null])
  })
})
it('with only eBay chosen: the reports of any channel and its own, never one that Amazon makes', () => expect(ofEbay(reportRows(null)).map((r) => r.id)).toEqual(expect.arrayContaining(['campaign', 'advertised-product', 'ebay-economics'])))
it('… and nothing else', () => expect(ofEbay(reportRows(null))).toHaveLength(3))
it('🔴 the days that a change does not count are named', () => {
  const said = (todayLeftOut: boolean, lateDays?: number) => leftOutSaid({ todayLeftOut, lateDays })
  expect([leftOutSaid(null), leftOutSaid(undefined), said(false), said(true)]).toEqual(['No change is said: Nexus has no days with numbers on both sides.', null, null, 'Today is not in the change: its numbers are not complete.'])
  expect([said(false, 1), said(false, 4)]).toEqual(['The last day has no numbers yet, so it is not in the change.', 'The last 4 days have no numbers yet, so they are not in the change.'])
  const some = (leftOut: Array<{ market: string; days: number }>, more = {}) => leftOutSaid({ todayLeftOut: false, leftOut, ...more })
  expect([some([{ market: 'IT', days: 4 }]), some([{ market: 'DE', days: 10 }, { market: 'IT', days: 6 }, { market: 'FR', days: 6 }]), some([{ market: 'IT', days: 1 }], { weekly: true }), some([{ market: 'IT', days: 4 }], { todayLeftOut: true })]).toEqual([
    'Not in the change, because one of its two sides has no numbers: 4 days of Italy.', 'Not in the change, because one of its two sides has no numbers: 10 days of Germany and 6 days of Italy and France.',
    'Not in the change, because one of its two sides has no numbers: 1 week of Italy.', 'Today is not in the change: its numbers are not complete. Also not in it, because one of its two sides has no numbers: 4 days of Italy.'])
  expect([said(true, 1), said(true, 4)]).toEqual(['Today and yesterday have no numbers yet, so they are not in the change.', 'Today and the 4 days before it have no numbers yet, so they are not in the change.'])
})
it('🔴 the report of the files that were read in is there, and opens on the days of the file', () => {
  expect([fileReport({ windowStart: '2026-03-01T00:00:00.000Z', windowEnd: '2026-03-31' }), fileReport(undefined)]).toEqual(['/marketing/ads/reporting/console-import?chs=amazon&from=2026-03-01&to=2026-03-31', '/marketing/ads/reporting/console-import?chs=amazon'])
  expect([notMade('console-import'), reportSaid('console-import').name, notMade('no-such')?.title]).toEqual([null, 'Read from files', 'There is no such report'])
})
it('🔴 one line is said as one', () => {
  expect([linesSaid(1, 'searches'), linesSaid(1, 'campaigns'), linesSaid(0, 'searches'), linesSaid(2300, 'hours')]).toEqual(['1 search', '1 campaign', '0 searches', '2,300 hours'])
  expect(['places', 'searches', 'days', 'addresses'].map(oneOf)).toEqual(['place', 'search', 'day', 'address'])
})
it('🔴 what is wrong with a sum of their own, in words of a person', () => {
  expect(['"ordrs" is not a metric on this report (at position 8)', 'The formula ends unexpectedly', 'Missing a closing bracket (at position 8)', 'Unexpected closing bracket (at position 3)', 'Unexpected character "%" (at position 5)', 'A formula must reference at least one metric — a constant is not a metric', null].map(sumSaid))
    .toEqual(['There is no number “ordrs” here. Take one from “Put in”', 'The sum is not complete', 'A bracket “)” is missing', 'There is one bracket “)” too much', '“%” cannot stand in a sum', 'Put in one number of the report at least', 'The sum is not complete'])
})
it('🔴 a file that knows only the whole month says so when a part of it is chosen', () => {
  expect([notWholeSaid({ lines: 1, from: '2026-03-01', to: '2026-03-31' }), notWholeSaid({ lines: 40, from: '2026-03-01', to: '2026-04-02' })]).toEqual([
    '1 line of your files has one sum for 1 Mar to 31 Mar. That is more than the days you chose, so it is not in the numbers.', '40 lines of your files have one sum each for days from 1 Mar to 2 Apr. That is more than the days you chose, so they are not in the numbers.'])
})
it('🔴 lines of two files that nobody can tell apart, and a file that names no product', () => {
  expect(unsureSaid(1)).toBe('1 line of this file can be the same as one of another file. One of the two files does not name the ad, the product, the keyword or the place, so nobody can know. All of them will count. Files with the same columns can be told apart.')
  expect(unsureSaid(40, { from: '2026-03-01', to: '2026-03-07' })).toMatch(/^40 lines of 1 Mar to 7 Mar can be the same as lines of another file\..* All of them are in the numbers\./)
  expect(namelessSaid(2)).toMatch(/^2 lines have other numbers than before, for the same days\. This file names no ad and no product\./)
})
