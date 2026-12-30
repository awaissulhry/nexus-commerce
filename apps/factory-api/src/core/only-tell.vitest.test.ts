import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { oncePerRevision } from '../modules/sales/mtm/fingerprint'
import { duringWrite, mayAct, requestOf, startsShared, tellsAgain, writtenBy, type Asking } from './only-tell'

/** The doors of a request that only asks (core/only-tell.pg.vitest.test.ts has them in the real app), and the work that requests share. */

/** Runs it as a request that only asks does. */
const asking = <T>(work: () => Promise<T>): { readonly now: Asking; readonly answer: Promise<T> } => {
  const now: Asking = { refused: false, toldAgain: false }
  let answer!: Promise<T>
  duringWrite({ of: 'made-up', actorId: 'a-1', asking: now }, () => {
    answer = work()
  })
  return { now, answer }
}

describe('behind closed doors', () => {
  it('nothing is refused outside; inside each door refuses, also after a wait, and the request knows it', async () => {
    expect(() => mayAct()).not.toThrow()
    const quiet = asking(async () => 'read only')
    expect([await quiet.answer, quiet.now.refused]).toEqual(['read only', false])
    const acts = asking(async () => {
      await new Promise((done) => setTimeout(done, 1))
      mayAct()
    })
    await expect(acts.answer).rejects.toMatchObject({ code: 'conflict' })
    expect(acts.now.refused).toBe(true)
    expect(() => mayAct()).not.toThrow()
  })

  it('a request is known by its method and its address, and by nothing that was typed; a job is nobody’s', () => {
    expect(requestOf('POST', '/api/made-up/1')).toMatch(/^[0-9a-f]{32}$/)
    expect(new Set([requestOf('POST', '/a/1'), requestOf('PUT', '/a/1'), requestOf('POST', '/a/2'), requestOf('POST', '/a/1?looks=for')]).size).toBe(3)
    expect(writtenBy('a-1')).toBeUndefined()
    const of: (string | undefined)[] = []
    duringWrite({ of: 'made-up', actorId: 'a-1', asking: null }, () => {
      // What the server does for somebody else in the middle of it does not say where it came from.
      of.push(writtenBy('a-1'), writtenBy('the-system'))
      expect(() => mayAct()).not.toThrow()
      expect(startsShared()).toBe(true)
      tellsAgain()
    })
    duringWrite({ of: 'made-up', actorId: null, asking: null }, () => of.push(writtenBy('a-1')))
    expect([...of, writtenBy('a-1')]).toEqual(['made-up', undefined, undefined, undefined])
  })

  it('work that is shared: a press never waits for what a question started, and a question may wait for what a press started', async () => {
    let made = 0
    const make = async () => {
      made += 1
      await new Promise((done) => setTimeout(done, 5))
      mayAct()
      return `worksheet ${made}`
    }
    const question = asking(() => oncePerRevision('r-1', make))
    const press = oncePerRevision('r-1', make)
    await expect(question.answer).rejects.toMatchObject({ code: 'conflict' })
    expect([await press, made]).toEqual(['worksheet 2', 2])
    const first = oncePerRevision('r-2', make)
    const joins = asking(() => oncePerRevision('r-2', make))
    expect([await first, await joins.answer, made, joins.now.refused]).toEqual(['worksheet 3', 'worksheet 3', 3, false])
  })

  it('every promise that is kept for the whole process is named here, with why a question does no harm to it', () => {
    const SHARED: Record<string, string> = {
      'modules/sales/mtm/fingerprint.ts running': 'asks startsShared',
      'modules/product/images/bytes.ts reading': 'asks startsShared',
      'platform/gateway/wide-account.ts looked': 'a look that was refused is forgotten, and the next one looks again; nobody hears of it',
      'platform/branding/pictures.ts looked': 'reckons a picture, and goes through no door',
      'platform/portal/clock.ts zones': 'kept for one request',
      'modules/plant/said.ts SAID': 'kept for one request (its context is the key), and only reads lists of words',
      'modules/production/print-start/open-pdf.ts turn': 'only the turn is shared: each runs its own work in it',
    }
    const src = new URL('../', import.meta.url)
    const kept = /^(?:export )?(?:const|let) (\w+)(?:: [^=]*Promise<[^=]*)? = new (?:Map|WeakMap)<.*Promise<|^(?:export )?let (\w+): [^=]*Promise</gm
    const found: string[] = []
    for (const file of readdirSync(src, { recursive: true }) as string[]) {
      if (!file.endsWith('.ts') || /\.test\.ts$|(^|\/)testing(\/|\.ts$)/.test(file)) continue
      const text = readFileSync(new URL(file, src), 'utf8')
      if (text.includes('Promise<')) for (const one of text.matchAll(kept)) found.push(`${file} ${one[1] ?? one[2]}`)
    }
    expect(found.sort()).toEqual(Object.keys(SHARED).sort())
    for (const [name, why] of Object.entries(SHARED)) if (why === 'asks startsShared') expect(readFileSync(new URL(name.split(' ')[0]!, src), 'utf8'), name).toContain('startsShared()')
    expect(startsShared()).toBe(true)
  })
})
