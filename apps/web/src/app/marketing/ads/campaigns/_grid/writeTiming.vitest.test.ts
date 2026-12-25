/**
 * CM-27 — the same edit reaches Amazon with the same timing from every campaign-manager screen.
 *
 * The Campaigns grid and the campaign Details tab send a person's edit now (`applyImmediately: true`; the ads drain
 * picks it up within a minute). Other screens sent theirs with `applyImmediately: false`: a grace window that nothing on
 * those pages could cancel. So a change took a minute from one page and five from the next. A screen without a "Stop" uses
 * `SEND_NOW`.
 *
 * The Ad Manager (`_manager/`, and `_one/`: the pages of one campaign, ad group and portfolio) has a button that stops a
 * change: there an edit waits 20 seconds (`stopWindow: 'person'`), the window counts them down from the time the server gives,
 * and "Stop" takes it out of the queue. The time and what a write asks stand in one file (`_manager/wait.ts`). A stop (sleep,
 * pause, archive), the places and eBay go at once, and the window says so.
 *
 * Node, no DOM: the screens are read as source, the way the other campaign-manager guards here do.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SEND_NOW } from '../../_shared/adsWrite'
import type { Step } from '../_manager/changes'
import { AT_ONCE, HELD, RULE_WAIT_SECONDS, WAIT_SECONDS, goesSays, secondsLeft, stopAtOf, stopSays, waitWords } from '../_manager/wait'

const ADS = join(__dirname, '..', '..')
const SCREENS = [join(ADS, 'campaigns'), join(ADS, '_shared')]

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...sources(p))
    else if (/\.tsx?$/.test(name) && !name.includes('.vitest.test.')) out.push(p)
  }
  return out
}

describe('CM-27 — one timing for a person\'s edit', () => {
  it('SEND_NOW sends the change now', () => {
    expect(SEND_NOW).toEqual({ applyImmediately: true })
  })

  it('no screen holds an edit for the five minutes of Nexus itself, and only the Ad Manager\'s one file asks for the wait of a person', () => {
    const asks = (r: RegExp) => SCREENS.flatMap(sources).filter((p) => r.test(readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''))).map((p) => p.slice(ADS.length + 1))
    expect(asks(/applyImmediately:\s*false/)).toEqual([])
    expect(asks(/stopWindow/)).toEqual(['campaigns/_manager/wait.ts'])
    expect([HELD, AT_ONCE]).toEqual([{ stopWindow: 'person' }, { applyImmediately: true }])
  })

  it('the Ad Manager may hold one, because it says how long and can stop it; number, words and clock come from one line', () => {
    const src = (f: string) => readFileSync(join(ADS, 'campaigns', '_manager', f), 'utf8')
    expect(src('send.ts')).toMatch(/method: 'DELETE', path: `\/api\/advertising\/mutations\//)
    expect(WAIT_SECONDS).toBe(20)
    expect([waitWords(), waitWords(1), waitWords(RULE_WAIT_SECONDS)]).toEqual(['20 seconds', '1 second', '5 minutes'])
    expect([stopSays(), stopSays(3, 14), stopSays(1, 9, 3)]).toEqual(['You can stop it for 20 seconds.', 'You can stop them for 14 seconds.', 'You can stop 1 of them for 9 seconds.'])
    // No other file of the Ad Manager writes the time out by itself.
    const alone = [...sources(join(ADS, 'campaigns', '_manager')), ...sources(join(ADS, 'campaigns', '_one'))].filter((p) => !p.endsWith('wait.ts') && /(5|five) minutes(?! keeps| the API)|20 seconds/.test(readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')))
    expect(alone.map((p) => p.slice(ADS.length + 1))).toEqual([])
  })

  it('the clock counts down from the time of the server; a clock that is wrong gets the whole wait from now', () => {
    const now = Date.parse('2026-01-01T10:00:00Z')
    expect([stopAtOf('2026-01-01T10:00:14Z', now), stopAtOf('2026-01-01T09:58:00Z', now), stopAtOf('2026-01-01T10:07:00Z', now)]).toEqual([now + 14_000, now + 20_000, now + 20_000])
    expect([stopAtOf(null, now), stopAtOf(undefined, now)]).toEqual([undefined, undefined])
    expect([secondsLeft(now + 13_200, now), secondsLeft(now, now + 5)]).toEqual([14, 0])
  })

  it('before the click it says what waits and what goes at once', () => {
    const s = (kind: Step['kind'], over: { stops?: boolean; channel?: 'EBAY'; to?: 'nexus' } = {}) => ({ kind, to: over.to ?? ('shop' as const), stops: over.stops, line: { channel: over.channel ?? ('AMAZON' as const) } })
    expect(goesSays([s('budget')])).toBe('Amazon gets it after 20 seconds, so you can stop it.')
    expect(goesSays([s('onoff', { stops: true })])).toBe('A stop goes at once.')
    expect(goesSays([s('places')])).toBe('The places go to Amazon at once.')
    expect(goesSays([s('budget', { channel: 'EBAY' })])).toBe('eBay gets it at once.')
    expect(goesSays([s('budget'), s('places')])).toBe('Amazon gets it after 20 seconds, so you can stop it. The places go at once.')
    expect(goesSays([s('budget'), s('onoff', { stops: true }), s('budget', { channel: 'EBAY' })])).toBe('Amazon gets it after 20 seconds, so you can stop it. A stop and eBay’s changes go at once.')
    expect(goesSays([s('may', { to: 'nexus' })])).toBe('')
  })

  it('the pages of one campaign, ad group and portfolio ask for the wait only through that file', () => {
    const alone = sources(join(ADS, 'campaigns', '_one')).filter((p) => /applyImmediately|stopWindow/.test(readFileSync(p, 'utf8')))
    expect(alone).toEqual([])
    expect(readFileSync(join(ADS, 'campaigns', '_one', 'plans.ts'), 'utf8')).toMatch(/import \{ AT_ONCE, HELD \} from '\.\.\/_manager\/wait'/)
  })
})
