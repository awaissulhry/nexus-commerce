/**
 * Messages — "Answers from Nexus go out": which word opens a channel and which one shuts it. No database: the page's words are given, the lines of
 * the server are set here. The press itself, and what stood there before it: way-switch.vitest.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MessageRoute } from '@nexus/shared/messages'

vi.mock('../../db.js', () => ({ default: {} }))
import { claudeMayWrite, routeState, routesOf, saysNo, wayOf, wordsOf, type Switches } from './message-ways.js'

const NOW = '2026-12-29T12:00:00.000Z'
const LINES = ['NEXUS_MESSAGES_SENDING', 'NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES', 'NEXUS_ENABLE_AMAZON_MESSAGING', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_OUTBOUND_EMAILS', 'RESEND_API_KEY']
/** A made-up key: the server's own mail service, as it was before a business could have its own. */
const MAILS = { NEXUS_ENABLE_OUTBOUND_EMAILS: 'true', RESEND_API_KEY: 're_test_key_0000' }
const ROUTES: MessageRoute[] = ['AMAZON', 'AMAZON_MAIL', 'EBAY', 'EMAIL', 'ETSY', 'INSTAGRAM', 'MESSENGER', 'WHATSAPP']
const said = (words: Record<string, boolean> = {}, mails = true): Switches => ({ mails, words: Object.fromEntries(Object.entries(words).map(([way, on]) => [way, { on, at: NOW, by: 'u' }])) })
const open = (switches: Switches) => ROUTES.filter((route) => routeState(route, switches).open)
const server = (over: Record<string, string> = {}) => { for (const name of LINES) vi.stubEnv(name, over[name] ?? '') }

beforeEach(() => server())
afterEach(() => { vi.unstubAllEnvs() })

describe('born Off', () => {
  it('🔴 nobody pressed and the server says nothing: no route is open, and Claude cannot write to eBay or Amazon', async () => {
    expect(open(said())).toEqual([])
    expect([await claudeMayWrite('AMAZON', said()), await claudeMayWrite('EBAY', said())]).toEqual([false, false])
  })
  it('🔴 the lines of live today (the old lines on, the list empty) open nothing', () => {
    server({ NEXUS_ENABLE_MESSAGES: '1', NEXUS_ENABLE_AMAZON_MESSAGING: 'true', NEXUS_ENABLE_EBAY_MESSAGING: 'true', NEXUS_ENABLE_OUTBOUND_EMAILS: 'true' })
    expect(open(said())).toEqual([])
  })
})

describe('without a word on the page it is as before', () => {
  const old = { NEXUS_ENABLE_MESSAGES: '1', NEXUS_MESSAGES_LIVE_ROUTES: ' ebay , AMAZON', NEXUS_ENABLE_EBAY_MESSAGING: 'true', NEXUS_ENABLE_AMAZON_MESSAGING: 'true' }
  it('the list of the server opens a route only with its old line and with the message processes on', () => {
    server(old)
    expect(open(said())).toEqual(['AMAZON', 'EBAY'])
    expect(routeState('EBAY', said())).toMatchObject({ by: 'SERVER', since: null })
    // Each of the three alone keeps the route shut, as before. A missing line is no "yes" here.
    for (const [name, left] of [['NEXUS_ENABLE_MESSAGES', []], ['NEXUS_MESSAGES_LIVE_ROUTES', []], ['NEXUS_ENABLE_AMAZON_MESSAGING', ['EBAY']]] as const) { server({ ...old, [name]: '' }); expect(open(said()), name).toEqual(left) }
    server({ ...old, NEXUS_MESSAGES_LIVE_ROUTES: 'INSTAGRAM,MESSENGER,WHATSAPP,ETSY,ALL,*' })
    expect(open(said())).toEqual([])
  })
  it('a mail also needs a mail service', () => {
    server({ ...old, NEXUS_MESSAGES_LIVE_ROUTES: 'EMAIL,AMAZON_MAIL', ...MAILS })
    expect([open(said()), open(said({}, false))]).toEqual([['AMAZON_MAIL', 'EMAIL'], []])
  })
  it('Claude: the old line of the channel alone, and a mail with the server’s own mail service', async () => {
    server({ NEXUS_ENABLE_EBAY_MESSAGING: 'true', ...MAILS })
    expect([await claudeMayWrite('EBAY', said()), await claudeMayWrite('AMAZON', said()), await claudeMayWrite('EMAIL', said()), await claudeMayWrite('EMAIL', said({}, false))]).toEqual([true, false, true, false])
  })
  it('🔴 an owner sets up the mail of the business (Settings › Mail): that alone lets no mail go to a buyer, of Claude or of a chat', async () => {
    // `mails` is true now, although the server has no line, or a line without a key.
    for (const lines of [{}, { NEXUS_ENABLE_OUTBOUND_EMAILS: 'true' }, { RESEND_API_KEY: MAILS.RESEND_API_KEY }]) {
      server({ ...old, NEXUS_MESSAGES_LIVE_ROUTES: 'EMAIL,AMAZON_MAIL', ...lines })
      expect([await claudeMayWrite('EMAIL', said({}, true)), open(said({}, true))]).toEqual([false, []])
    }
    // The switch in Messages › Settings does, with no line at all.
    server()
    expect([await claudeMayWrite('EMAIL', said({ EMAIL: true })), open(said({ EMAIL: true }))]).toEqual([true, ['EMAIL']])
  })
})

describe('the word of a person', () => {
  it('🔴 On opens this one channel, with no line on the server, and says since when', async () => {
    expect(open(said({ EBAY: true }))).toEqual(['EBAY'])
    expect(open(said({ AMAZON: true }))).toEqual(['AMAZON', 'AMAZON_MAIL'])
    expect(open(said({ AMAZON: true }, false))).toEqual(['AMAZON'])
    expect(open(said({ INSTAGRAM: true, MESSENGER: true }))).toEqual(['INSTAGRAM', 'MESSENGER'])
    expect(routeState('EBAY', said({ EBAY: true }))).toEqual({ open: true, by: 'PERSON', since: new Date(NOW), stopped: null })
    expect([await claudeMayWrite('EBAY', said({ EBAY: true })), await claudeMayWrite('AMAZON', said({ EBAY: true }))]).toEqual([true, false])
  })
  it('🔴 Off wins over every line of the server, for Claude too', async () => {
    server({ NEXUS_ENABLE_MESSAGES: '1', NEXUS_MESSAGES_LIVE_ROUTES: 'EBAY,AMAZON,EMAIL,AMAZON_MAIL', NEXUS_ENABLE_AMAZON_MESSAGING: 'true', NEXUS_ENABLE_EBAY_MESSAGING: 'true', NEXUS_ENABLE_OUTBOUND_EMAILS: 'true' })
    expect(open(said({ EBAY: false, AMAZON: false, EMAIL: false }))).toEqual([])
    for (const way of ['EBAY', 'AMAZON', 'EMAIL'] as const) expect(await claudeMayWrite(way, said({ [way]: false })), way).toBe(false)
  })
  it('🔴 a line that says 0 stops it, whatever the page says', async () => {
    const all = said({ EBAY: true, AMAZON: true, EMAIL: true, INSTAGRAM: true, MESSENGER: true })
    for (const name of ['NEXUS_MESSAGES_SENDING', 'NEXUS_ENABLE_MESSAGES']) for (const no of ['0', 'false', 'off']) { server({ [name]: no }); expect(open(all), `${name}=${no}`).toEqual([]); expect(routeState('EBAY', all).stopped).toMatch(/server/) }
    server({ NEXUS_ENABLE_EBAY_MESSAGING: '0' })
    expect(open(all)).toEqual(['AMAZON', 'AMAZON_MAIL', 'EMAIL', 'INSTAGRAM', 'MESSENGER'])
    server({ NEXUS_MESSAGES_SENDING: '0' })
    for (const way of ['EBAY', 'AMAZON', 'EMAIL'] as const) expect(await claudeMayWrite(way, all), way).toBe(false)
  })
})

it('what stands in the database is read with care: no word is Off', () => {
  for (const value of [null, undefined, 'on', [], { EBAY: true }, { EBAY: { on: 'yes', at: NOW } }, { EBAY: { on: true } }, { EBAY: { on: true, at: 'soon' } }, { ETSY: { on: true, at: NOW } }]) expect(wordsOf(value), JSON.stringify(value)).toEqual({})
  expect(wordsOf({ EBAY: { on: true, at: NOW, by: 7 }, WHATSAPP: { on: true, at: NOW } })).toEqual({ EBAY: { on: true, at: NOW, by: null } })
  expect([routesOf('AMAZON'), wayOf('AMAZON_MAIL'), wayOf('ETSY')]).toEqual([['AMAZON', 'AMAZON_MAIL'], 'AMAZON', null])
  vi.stubEnv('NEXUS_MESSAGES_SENDING', 'what?')
  expect(saysNo('NEXUS_MESSAGES_SENDING')).toBe(false)
})
