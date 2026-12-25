/**
 * CM-27 — the same edit reaches Amazon with the same timing from every campaign-manager screen.
 *
 * The Campaigns grid and the campaign Details tab send a person's edit now (`applyImmediately: true`; the ads drain
 * picks it up within a minute). Other screens sent theirs with `applyImmediately: false`: a grace window that nothing on
 * those pages could cancel. So a change took a minute from one page and five from the next. A screen without a "Stop" uses
 * `SEND_NOW`.
 *
 * The Ad Manager (`_manager/`, and `_one/`: the pages of one campaign, ad group and portfolio) has a button that stops a change: there an edit waits, the window says how
 * long, and "Stop" takes it out of the queue. The time and what a write asks stand in one file (`_manager/wait.ts`). A stop
 * (sleep, pause, archive) still goes at once.
 *
 * Node, no DOM: the screens are read as source, the way the other campaign-manager guards here do.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SEND_NOW } from '../../_shared/adsWrite'
import { WAIT_SECONDS, stopSays, waitWords } from '../_manager/wait'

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

  it('no screen without a Stop holds an edit: only the Ad Manager\'s one file about waiting says it', () => {
    const held = SCREENS.flatMap(sources).filter((p) => /applyImmediately:\s*false/.test(readFileSync(p, 'utf8')))
    expect(held.map((p) => p.slice(ADS.length + 1))).toEqual(['campaigns/_manager/wait.ts'])
  })

  it('the Ad Manager may hold one, because it says how long and can stop it; number, words and clock come from one line', () => {
    const src = (f: string) => readFileSync(join(ADS, 'campaigns', '_manager', f), 'utf8')
    expect(src('send.ts')).toMatch(/method: 'DELETE', path: `\/api\/advertising\/mutations\//)
    expect(waitWords(300)).toBe('5 minutes')
    expect(waitWords(20)).toBe('20 seconds')
    expect(stopSays()).toBe(`You can stop it for ${waitWords(WAIT_SECONDS)}.`)
    // No other file of the Ad Manager writes the time out by itself.
    const alone = [...sources(join(ADS, 'campaigns', '_manager')), ...sources(join(ADS, 'campaigns', '_one'))].filter((p) => !p.endsWith('wait.ts') && /(5|five) minutes(?! keeps| the API)|20 seconds/.test(readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')))
    expect(alone.map((p) => p.slice(ADS.length + 1))).toEqual([])
  })

  it('the pages of one campaign, ad group and portfolio ask for the wait only through that file', () => {
    const alone = sources(join(ADS, 'campaigns', '_one')).filter((p) => /applyImmediately/.test(readFileSync(p, 'utf8')))
    expect(alone).toEqual([])
    expect(readFileSync(join(ADS, 'campaigns', '_one', 'plans.ts'), 'utf8')).toMatch(/import \{ AT_ONCE, HELD \} from '\.\.\/_manager\/wait'/)
  })
})
