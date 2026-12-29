import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { answeringRoutes, type AnsweringRoute } from '../answers/routes'
import type { WebAsk } from './calls'
import { refusedOf } from './faults'
import { FROM_THE_ENVELOPE, LATER } from './later'
import { readBack, type WrittenAsk } from './read'

/**
 * WHAT THE WEB ASKS, THE API UNDERSTANDS (scripts/factory/check-web-asks.mjs runs this): every request of the web (./calls.ts, written down by
 * ./read.ts) is held against its route's own contract (./faults.ts). `answers.vitest.test.ts` does the same for the way back.
 *
 * A line `POST /a/b · body .size is a word it does not know · areas/x/api.ts` says: that request is refused (400) before anybody looks at it, and the
 * person reads "This could not be read", or worse nothing. Send only what the contract knows, or let the contract know it.
 *
 * `scripts/factory/web-asks-known.json` holds the lines that were read by a person and are right: the page asks only when a check before it passed, or
 * two values always go together. Such a line names the file that asks and, after ←, the file that makes the word: another caller of the same function is
 * a new line. (A query built inside the asking file names that file alone: give such a function a type that takes no empty value.) The list
 * only gets shorter by itself: a new line is red here until it is repaired, or read and added by hand.
 */
const [, , asksFile, knownFile] = process.argv
const KNOWN = knownFile!

/** The file that makes the wrong word, out of "a value, areas/x/Page.tsx:12": two pages that call one function are two lines, so that the one a person read hides no other. */
const madeIn = (from: string): string | null => /([\w@()[\]./-]+\.tsx?):\d+/.exec(from)?.[1] ?? null

export function linesOf(asks: readonly WebAsk[], routes: readonly AnsweringRoute[]): Map<string, string> {
  const lines = new Map<string, string>()
  const fileOf = (at: string): string => at.split(':')[0]!
  for (const ask of asks) {
    const { refused, nowhere } = refusedOf(ask, routes)
    for (const one of nowhere) lines.set(`${one} · no such route · ${fileOf(ask.at)}`, ask.at)
    for (const { route, part, fault } of refused) {
      if (route.startsWith('LATER') && FROM_THE_ENVELOPE.has(fault.at)) continue
      // Any text where the contract has a list of words: the page offers that list, and only a person can see it.
      if (fault.what.startsWith('is any text')) continue
      const asks = fileOf(ask.at)
      const made = madeIn(fault.from)
      lines.set(`${route} · ${part} ${fault.at ? `.${fault.at} ` : ''}${fault.what} · ${asks}${made && made !== asks ? ` ← ${made}` : ''}`, `${ask.at}, made at ${fault.from}`)
    }
  }
  return lines
}

if (asksFile) {
  const asks = (JSON.parse(readFileSync(asksFile, 'utf8')) as readonly WrittenAsk[]).map((ask): WebAsk => ({ ...ask, query: readBack(ask.query), body: readBack(ask.body) }))
  const routes = await answeringRoutes(fileURLToPath(new URL('../..', import.meta.url)))
  // The two routes of the app itself (core/app.ts) stand in no routes file.
  const own = ['/health', '/ready'].map((url): AnsweringRoute => ({ method: 'GET', url, answers: new Map() }))
  const all: AnsweringRoute[] = [...routes, ...own, ...Object.entries(LATER).map(([url, body]) => ({ method: 'LATER', url, body, answers: new Map() }))]
  const lines = linesOf(asks, all)
  const known = JSON.parse(readFileSync(KNOWN, 'utf8')) as readonly string[]
  if (process.env.FACTORY_WEB_ASKS_KNOWN === 'write') writeFileSync(KNOWN, `${JSON.stringify([...lines.keys()].sort(), null, 2)}\n`)
  const listed = new Set(known)
  const fresh = [...lines].filter(([line]) => !listed.has(line)).sort()
  const gone = known.filter((line) => !lines.has(line))
  // It reaches what it should: far fewer requests or routes would mean that it looks at nothing.
  const met = new Set(asks.flatMap((ask) => ask.to.map((one) => one.path))).size
  const few = asks.length < 4_500 || routes.length < 4_000 || met < 2_500
  if (few) console.error(`check-web-asks: only ${asks.length} requests at ${met} addresses and ${routes.length} routes were found: it does not look at everything any more.`)
  if (fresh.length > 0) console.error(`check-web-asks: ${fresh.length} request(s) that the API refuses:\n${fresh.map(([line, at]) => `  ${line}\n      ${at}`).join('\n')}`)
  if (gone.length > 0) console.error(`check-web-asks: ${gone.length} line(s) of web-asks-known.json are repaired: take them off:\n${gone.map((line) => `  ${line}`).join('\n')}`)
  if (few || fresh.length > 0 || gone.length > 0) process.exit(1)
  console.log(`check-web-asks: ok (${asks.length} requests, ${routes.length} routes, ${known.length} read by a person)`)
  process.exit(0)
}
