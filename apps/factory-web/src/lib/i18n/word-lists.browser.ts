import * as React from 'react'
import { PACK_MARK } from './pack-mark'
import { sayLater } from './say-later'
import type { WordList } from './word-lists'

/**
 * The browser's word lists (word-lists.ts says why): each list has an address of its own (app/words), is asked for once and kept while the tab lives;
 * the browser keeps the answer until the app's words change.
 *
 *   before a part shows     it brings its lists (lists.tsx): those it names, and those its program reads by itself (`readsLists` at the top of a file).
 *                           So a press finds every word it can need, without a network too.
 *   reading while drawing   a list that is not here all the same makes the drawing wait for it (a thrown promise, as Suspense wants).
 *   reading in a press      nothing can wait: "…" stands where a word would, the list is asked for, and the console names the reader that forgot it.
 *   a list does not come    it is asked again (a little later each time, when the network is back, by "Try again"), and `<html data-words="late">` shows the
 *                           line that says so (WordsLine.tsx) once a part waits for it. "other": words of another version of the app came; "new": the
 *                           server serves a new version (lib/new-version). Words of another version are asked for again a few times: while servers
 *                           change, a new page may have been answered by the old one.
 */
export type { WordList } from './word-lists'

type Words = Record<string, string>
/** What the address answers: the words, and the version of the app that said them. */
export interface Answer {
  readonly version: string
  readonly words: Words
}
interface Held {
  readonly words: Words
  state: 'new' | 'asked' | 'late' | 'here'
  /** This round of tries: fails after the last one. For a press, which can say so. */
  asked: Promise<void> | null
  /** Comes when the list is here, however late. For a drawing, which waits. */
  readonly coming: Promise<void>
  readonly came: () => void
  /** A part of the page cannot show without it. */
  waited: boolean
  missed: number
  /** Its words are of another version of the app than this page. */
  other: boolean
  /** So often it was asked for again since. */
  corrected: number
}

let mine = '0'
/** The version of the app's words this page was made with. */
export const readListsFrom = (version: string): void => void (mine = version)

const HELD = new Map<string, Held>()
const heldOf = (name: string): Held => {
  let held = HELD.get(name)
  if (!held) {
    let came = () => undefined as void
    const coming = new Promise<void>((resolve) => (came = resolve))
    HELD.set(name, (held = { words: {}, state: 'new', asked: null, coming, came, waited: false, missed: 0, other: false, corrected: 0 }))
  }
  return held
}

const tellers = new Set<() => void>()
export function onList(tell: () => void): () => void {
  tellers.add(tell)
  return () => void tellers.delete(tell)
}

let newVersion = false
/** The server serves another version than this page is of (lib/new-version, the floor's own watch): the page's one line says it. */
export function sayNewVersion(is: boolean): void {
  if (newVersion === is) return
  newVersion = is
  sayTrouble()
}

/** Says on the page what is wrong with its words, or that there is a new version, if anything (WordsLine.tsx draws it). */
function sayTrouble(): void {
  const all = [...HELD.values()]
  const trouble = all.some((held) => held.waited && held.state !== 'here' && held.missed > 1) ? 'late' : newVersion ? 'new' : all.some((held) => held.other) ? 'other' : null
  if (typeof document === 'undefined') return
  if (trouble) document.documentElement.dataset.words = trouble
  else delete document.documentElement.dataset.words
}
const changed = () => {
  sayTrouble()
  for (const tell of [...tellers]) tell()
}

/** The waits between the tries of one list: a phone that walks through a corridor gets its words without a press. */
const AGAIN_MS = [400, 1500, 4000]
const LATER_MS = 30_000
/** A question nobody answers is a missed one: a line that hangs must not hold a page for good. */
const PATIENCE_MS = 20_000
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function words(name: string): Promise<Answer> {
  const answer = await fetch(`/words/${mine}/${name}.json`, typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(PATIENCE_MS) } : undefined)
  if (!answer.ok) throw new Error(`words: ${name} answered ${answer.status}`)
  return (await answer.json()) as Answer
}

async function bring(name: string, held: Held, given: Promise<Answer> | undefined): Promise<void> {
  for (let turn = 0; ; turn++) {
    try {
      const answer = await (turn === 0 && given ? given : words(name))
      // While servers change, one of the other version may answer: ask once more, then take what there is, and say so.
      if (answer.version !== mine && turn === 0) throw new Error(`words: ${name} is of another version`)
      Object.assign(held.words, answer.words)
      Object.assign(held, { state: 'here', other: answer.version !== mine, missed: 0 })
      held.came()
      changed()
      if (held.other) later()
      return
    } catch (error) {
      if (held.state === 'here') return // the words of another version stay
      held.missed++
      sayTrouble()
      if (turn >= AGAIN_MS.length) {
        held.state = 'late'
        changed()
        later()
        throw error
      }
      await pause(AGAIN_MS[turn]!)
    }
  }
}

function ask(name: string, given?: Promise<Answer>): Held {
  const held = heldOf(name)
  if (held.state === 'new' || held.state === 'late') {
    held.state = 'asked'
    held.asked = bring(name, held, given)
    held.asked.catch(() => undefined) // who waits for it hears it
  }
  return held
}

/** Asks for the lists of a pack in one question (app/words/packs.ts), when none of them was asked for yet. One that the pack has not got is asked for alone. */
export function askPack(language: string, pack: string, lists: readonly string[]): void {
  if (lists.some((list) => heldOf(`${language}/${list}`).state !== 'new')) return
  const all = fetch(`/words/${mine}/${language}/${PACK_MARK}${pack}.json`, typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(PATIENCE_MS) } : undefined).then(async (answer) => {
    if (!answer.ok) throw new Error(`words: the pack ${pack} answered ${answer.status}`)
    return (await answer.json()) as { readonly version: string; readonly lists: Readonly<Record<string, Words>> }
  })
  for (const list of lists) {
    const given = all.then(({ version, lists: come }) => {
      if (!come[list]) throw new Error(`words: ${list} is not in the pack ${pack}`)
      return { version, words: come[list] }
    })
    given.catch(() => undefined) // asked again by itself
    ask(`${language}/${list}`, given)
  }
}

/** So often a list of another version is asked for again: servers change in minutes, not in hours. */
const CORRECT_MAX = 10
/** The right words in the place of those of another version. */
async function correct(name: string, held: Held): Promise<void> {
  held.corrected++
  const answer = await words(name).catch(() => null)
  if (!held.other) return
  if (answer?.version === mine) {
    for (const key of Object.keys(held.words)) if (!(key in answer.words)) delete held.words[key]
    Object.assign(held.words, answer.words)
    held.other = false
    changed()
  } else later()
}

/** Asks again for every list that did not come, and for those of another version. */
export function askAgain(): void {
  for (const [name, held] of [...HELD]) {
    if (held.state === 'late') ask(name)
    else if (held.other && held.corrected < CORRECT_MAX) void correct(name, held)
  }
}
let waiting = false
const later = () => {
  if (waiting) return
  waiting = true
  setTimeout(() => {
    waiting = false
    askAgain()
  }, LATER_MS)
}
if (typeof document !== 'undefined') {
  addEventListener('online', askAgain)
  // The line's "Try again" works also while the page is not alive yet.
  document.addEventListener('click', (event) => (event.target instanceof Element && event.target.closest('[data-words-again]') ? askAgain() : undefined))
}

export const listsReady = (names: readonly string[]): boolean => names.every((name) => HELD.get(name)?.state === 'here')

/** For a press: comes when all are here, fails when one does not come. */
export function loadLists(names: readonly string[]): Promise<void> | null {
  const waits = names.map((name) => ask(name)).filter((held) => held.state !== 'here')
  return waits.length === 0 ? null : Promise.all(waits.map((held) => held.asked)).then(() => undefined)
}

/** For a part that cannot show without them: comes when all are here, however late; meanwhile the page says that it waits. */
export function listsComing(names: readonly string[]): Promise<void> | null {
  const waits = names.map((name) => ask(name)).filter((held) => held.state !== 'here')
  if (waits.length === 0) return null
  for (const held of waits) held.waited = true
  return Promise.all(waits.map((held) => held.coming)).then(() => undefined)
}

/**
 * Whether React draws now. Outside of a drawing (a press, a timer, an effect) every hook React holds is one and the same function, the one that refuses;
 * word-lists-drawing.vitest.test.ts holds this against the renderer of the browser, React's own and the one Next brings.
 */
const drawing = (): boolean => {
  const inner = (React as unknown as Record<string, { H?: { useState?: unknown; useEffect?: unknown } | null } | undefined>)['__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE']
  return inner === undefined || (!!inner.H && inner.H.useState !== inner.H.useEffect)
}

/** A list by a name nobody wrote is an empty one. */
export function readList(language: string, list: string): WordList | undefined {
  const name = `${language}/${list}`
  const held = ask(name)
  if (held.state === 'here') return held.words
  if (drawing()) throw listsComing([name])
  console.warn(`words: "${name}" was read before it came; say it at the top of its reader's file: readsLists('${list}') (lib/i18n/program-lists.ts)`)
  return sayLater((key) => (held.state === 'here' ? held.words[key] : drawing() ? wait(name) : '…'))
}
const wait = (name: string): never => {
  throw listsComing([name])
}

/** The lists that are here (all there are: the server knows). */
export const listsOf = (language: string): string[] => [...HELD.keys()].filter((name) => name.startsWith(`${language}/`)).map((name) => name.slice(language.length + 1))
export const isList = (language: string, list: string): boolean => HELD.has(`${language}/${list}`)

export const noteListsInto = (_names: Set<string> | null): void => undefined
export const noteOfList = (_words: WordList, _like?: WordList): (() => void) | null => null

// ---- the lists that programs read by themselves (program-lists.ts) ----
const PROGRAMS = new Set<string>()
/** Set once the page is awake: a program that comes later (fetched ahead, a window that opens) has its lists asked for at once, and nobody waits for them. */
let whenLater: ((lists: readonly string[]) => void) | null = null
export const onLaterPrograms = (tell: (lists: readonly string[]) => void): void => void (whenLater = tell)
export const noteProgramLists = (lists: readonly string[]): void => {
  const fresh = lists.filter((list) => !PROGRAMS.has(list))
  for (const list of fresh) PROGRAMS.add(list)
  if (fresh.length > 0) whenLater?.(fresh)
}
/** The lists that the programs which are here read by themselves. */
export const programLists = (): readonly string[] => [...PROGRAMS]

// ---- the lists the server's page used: a line in the page asks for them while the page still arrives (lists.tsx), beside the programs ----
type Given = readonly [name: string, words: Promise<Answer>, version: string]
declare global {
  var __fwWords: { push: (given: Given) => unknown } | Given[] | undefined
}
const NAMED = new Set<string>()
const take = ([name, given, version]: Given) => {
  mine = version
  NAMED.add(name)
  ask(name, given)
  return NAMED.size
}
if (Array.isArray(globalThis.__fwWords)) globalThis.__fwWords.forEach(take)
globalThis.__fwWords = { push: take }

export const namedByThePage = (): readonly string[] => [...NAMED]
