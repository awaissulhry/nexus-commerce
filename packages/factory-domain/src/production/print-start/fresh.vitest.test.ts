import { describe, expect, it } from 'vitest'
import { designStands, type DesignFacts, type Keys, type Question, type ShownDesign } from './fresh'

/**
 * The rule against a world that keeps its own books. The world plays the events that can happen to an order, one after the other, and writes down for each line
 * when something last changed and when a person or the customer last chose or approved what it prints. The rule sees only what the database would show.
 */
type Event =
  | { readonly is: 'ASK' | 'ASK_AGAIN' | 'ASK_SHOWN' | 'YES' | 'NO' | 'BACK' | 'WITHDRAW' | 'REMOVE' | 'PICTURE' | 'ADD' | 'PRINT' }
  | { readonly is: 'CHOOSE' | 'KEEP' | 'NOTHING' | 'BY_HAND' | 'ASK_LINE' | 'PRODUCT'; readonly line: number }

interface Line {
  id: string
  product: number
  addedAt: number
  productAt: number | null
  shows: { fileId: string; keys: Keys; at: number; page: { of: Keys; product: string } | null; seen: Set<string> } | null
  own: Keys[]
}
interface World {
  time: number
  names: number
  lines: Line[]
  questions: (Omit<Question, 'files'> & { files: { id: string; keys: Keys; goneAt: number | null; prints: true }[]; withdrawn: boolean })[]
  picture: { id: string; keys: Keys; at: number } | null
  printed: { at: number; files: Keys[] }[]
  history: Happened[]
}
/** What the books read: every event with its time, and what it was about. */
type Happened = { readonly at: number } & (
  | { readonly is: 'ASK'; readonly question: string; readonly line: number | null; readonly contents: readonly string[] }
  | { readonly is: 'YES' | 'NO' | 'REMOVE'; readonly question: string }
  | { readonly is: 'PICTURE' | 'ADD' }
  | { readonly is: 'PRINT'; readonly contents: readonly string[] }
  | { readonly is: 'PUT'; readonly line: number; readonly content: string; readonly of: string | null }
  | { readonly is: 'KEEP' | 'NOTHING' | 'PRODUCT'; readonly line: number }
)

const start = (lines: number): World => ({
  time: lines,
  names: 0,
  lines: Array.from({ length: lines }, (_, index) => ({ id: `line-${index}`, product: 0, addedAt: index + 1, productAt: null, shows: null, own: [] })),
  questions: [],
  picture: null,
  printed: [],
  history: Array.from({ length: lines }, (_, index) => ({ is: 'ADD' as const, at: index + 1 })),
})
const copyOf = (world: World): World => ({
  ...world,
  lines: world.lines.map((line) => ({ ...line, own: [...line.own], shows: line.shows && { ...line.shows, seen: new Set(line.shows.seen) } })),
  questions: world.questions.map((question) => ({ ...question, files: question.files.map((file) => ({ ...file })) })),
  printed: [...world.printed],
  history: [...world.history],
})
const productOf = (line: Line): string => `${line.id}/${line.product}`
const factsOf = (world: World): DesignFacts => ({
  questions: world.questions.filter((question) => !question.withdrawn).reverse(),
  picture: world.picture,
  printed: world.printed,
  lines: world.lines.map((line) => ({ id: line.id, product: productOf(line), addedAt: line.addedAt, productAt: line.productAt, shows: line.shows as ShownDesign | null, own: line.own })),
})

/** The event on a copy of the world; null: it cannot happen now. */
function play(before: World, event: Event): World | null {
  const world = copyOf(before)
  const at = (world.time += 1)
  const name = (kind: string) => `${kind}${(world.names += 1)}`
  const standing = world.questions.filter((question) => !question.withdrawn)
  const last = standing.at(-1) ?? null
  const ask = (line: number | null, contents: readonly string[], answer: 'WAITS' | 'YES') => {
    const id = name('q')
    world.questions.push({ id, line: line === null ? null : world.lines[line]!.id, answer, askedAt: at, at, files: contents.map((content) => ({ id: name('f'), keys: [content], goneAt: null, prints: true as const })), withdrawn: false })
    world.history.push({ is: 'ASK', at, question: id, line, contents })
    if (answer === 'YES') world.history.push({ is: 'YES', at, question: id })
    return world
  }
  const answer = (value: 'YES' | 'NO') => {
    last!.answer = value as never
    last!.at = at as never
    world.history.push({ is: value, at, question: last!.id })
    return world
  }
  const line = 'line' in event ? world.lines[event.line] : undefined
  if ('line' in event && !line) return null
  const stands = designStands(factsOf(before))
  switch (event.is) {
    case 'ASK':
      return last?.answer === 'WAITS' ? null : ask(null, [name('drawing')], 'WAITS')
    case 'ASK_AGAIN': {
      const drawing = standing.findLast((question) => question.files.some((file) => file.keys[0]!.startsWith('drawing') && file.goneAt === null))
      return last?.answer === 'WAITS' || !drawing ? null : ask(null, [drawing.files[0]!.keys[0]!], 'WAITS')
    }
    case 'ASK_SHOWN': {
      const shown = [...new Set([...world.lines.flatMap((one) => (one.shows ? [one.shows.keys[0]!] : [])), ...(world.picture ? [world.picture.keys[0]!] : [])])]
      return last?.answer === 'WAITS' || shown.length === 0 ? null : ask(null, shown, 'WAITS')
    }
    case 'YES':
    case 'NO':
      return last?.answer === 'WAITS' ? answer(event.is) : null
    case 'BACK':
      return last?.answer === 'YES' ? answer('NO') : null
    case 'WITHDRAW':
      if (last?.answer !== 'WAITS') return null
      last.withdrawn = true
      return world
    case 'REMOVE':
      if (!last?.files.some((file) => file.goneAt === null)) return null
      for (const file of last.files) file.goneAt ??= at
      world.history.push({ is: 'REMOVE', at, question: last.id })
      return world
    case 'PICTURE':
      world.picture = { id: name('p'), keys: [name('picture')], at }
      world.history.push({ is: 'PICTURE', at })
      return world
    case 'ADD':
      if (world.lines.length >= 3) return null
      world.lines.push({ id: `line-${world.lines.length}`, product: 0, addedAt: at, productAt: null, shows: null, own: [] })
      world.history.push({ is: 'ADD', at })
      return world
    case 'PRINT': {
      if (stands.approved.length === 0) return null
      const files = standing.flatMap((question) => question.files).filter((file) => stands.approved.includes(file.id)).map((file) => file.keys)
      world.printed.push({ at, files })
      world.history.push({ is: 'PRINT', at, contents: files.map((keys) => keys[0]!) })
      return world
    }
    case 'CHOOSE': {
      const from = standing.flatMap((question) => question.files).find((file) => stands.offered.includes(file.id))
      if (!from) return null
      const content = name('page')
      line!.shows = { fileId: content, keys: [content], at, page: { of: from.keys, product: productOf(line!) }, seen: new Set([stands.lines.get(line!.id)!.token]) }
      line!.own.push([content])
      world.history.push({ is: 'PUT', at, line: event.line, content, of: from.keys[0]! })
      return world
    }
    case 'KEEP': {
      const word = standing.findLast((question) => question.line === null || question.line === line!.id)
      if (!line!.shows || (word && word.answer !== 'YES')) return null
      line!.shows.seen.add(stands.lines.get(line!.id)!.token)
      if (line!.shows.page) line!.shows.page = { ...line!.shows.page, product: productOf(line!) }
      world.history.push({ is: 'KEEP', at, line: event.line })
      return world
    }
    case 'NOTHING':
      if (!line!.shows) return null
      line!.shows = null
      world.history.push({ is: 'NOTHING', at, line: event.line })
      return world
    case 'BY_HAND': {
      const content = name('hand')
      line!.shows = { fileId: content, keys: [content], at, page: null, seen: new Set() }
      line!.own.push([content])
      world.history.push({ is: 'PUT', at, line: event.line, content, of: null })
      return world
    }
    case 'ASK_LINE':
      return line!.shows ? ask(event.line, [line!.shows.keys[0]!], 'YES') : null
    case 'PRODUCT':
      line!.product += 1
      line!.productAt = at
      world.history.push({ is: 'PRODUCT', at, line: event.line })
      return world
  }
}

/** The books: which lines must be asked about, from the history alone. A question that was withdrawn never was. */
function mustAsk(world: World): boolean[] {
  interface Book { content: string | null; of: string | null; forProduct: boolean; changed: number; chosen: number; /** When it was added, or got another product. */ self: number; printed: number; paper: readonly string[]; /** The paper still shows the last word. */ onPaper: boolean; had: Set<string> }
  interface Asked { id: string; line: number | null; contents: readonly string[]; answer: 'WAITS' | 'YES' | 'NO'; pictureSince: boolean; removed: boolean }
  const withdrawn = new Set(world.questions.filter((question) => question.withdrawn).map((question) => question.id))
  const lines: Book[] = []
  const questions: Asked[] = []
  const about = (question: Asked, index: number) => {
    const ofNoLine = question.contents.some((content) => !lines.some((line) => line.had.has(content)))
    return question.line !== null ? question.line === index : ofNoLine || question.contents.some((content) => lines[index]!.had.has(content))
  }
  /** Asked, or answered yes: what it shows is chosen by that, everything else is older than it. */
  const word = (question: Asked, at: number) =>
    lines.forEach((line, index) => {
      if (!about(question, index)) return
      // Another picture since they were asked, or the drawing was taken away: the yes was for before.
      const counts = !question.pictureSince && !question.removed
      const shown = line.content !== null && (question.contents.includes(line.content) || (line.of !== null && line.forProduct && question.contents.includes(line.of)))
      if (!shown || question.removed) line.changed = at
      else if (counts) line.chosen = at
      line.onPaper = counts && line.printed > line.self && question.contents.every((content) => line.paper.includes(content))
    })
  const changed = (line: Book, at: number) => Object.assign(line, { changed: at, onPaper: false })
  for (const event of world.history) {
    if ('question' in event && withdrawn.has(event.question)) continue
    const { at } = event
    const question = 'question' in event ? questions.find((one) => one.id === event.question) : undefined
    if (event.is === 'ADD') lines.push({ content: null, of: null, forProduct: true, changed: at, chosen: 0, self: at, printed: 0, paper: [], onPaper: false, had: new Set() })
    else if (event.is === 'PICTURE') {
      lines.forEach((line) => changed(line, at))
      questions.forEach((one) => (one.pictureSince = true))
    } else if (event.is === 'PRINT')
      // The paper shows a line only what the last word about it was about: of a page that was asked by itself since, the whole drawing says nothing.
      lines.forEach((line, index) => Object.assign(line, { printed: at, paper: event.contents, onPaper: questions.findLast((one) => about(one, index))?.contents.every((content) => event.contents.includes(content)) === true }))
    else if (event.is === 'ASK') {
      questions.push({ id: event.question, line: event.line, contents: event.contents, answer: 'WAITS', pictureSince: false, removed: false })
      word(questions.at(-1)!, at)
    } else if (event.is === 'YES') {
      question!.answer = 'YES'
      word(question!, at)
    } else if (event.is === 'NO') {
      question!.answer = 'NO'
      lines.forEach((line, index) => about(question!, index) && changed(line, at))
    } else if (event.is === 'REMOVE') {
      question!.removed = true
      lines.forEach((line, index) => questions.findLast((one) => about(one, index)) === question && changed(line, at))
    } else {
      const line = lines[event.line]!
      if (event.is === 'PUT') Object.assign(line, { content: event.content, of: event.of, forProduct: true, chosen: at, had: new Set([...line.had, event.content]) })
      else if (event.is === 'KEEP') Object.assign(line, { chosen: at, forProduct: true })
      else if (event.is === 'NOTHING') Object.assign(line, { content: null, of: null })
      else Object.assign(changed(line, at), { self: at, forProduct: false })
    }
  }
  return lines.map((line, index) => (line.content !== null ? line.changed > line.chosen : questions.some((one) => one.answer === 'YES' && about(one, index)) && !line.onPaper))
}

const GLOBAL = ['ASK', 'ASK_AGAIN', 'ASK_SHOWN', 'YES', 'NO', 'BACK', 'WITHDRAW', 'REMOVE', 'PICTURE', 'ADD', 'PRINT'] as const
const OF_A_LINE = ['CHOOSE', 'KEEP', 'NOTHING', 'BY_HAND', 'ASK_LINE', 'PRODUCT'] as const
const eventsOf = (world: World): Event[] => [...GLOBAL.map((is) => ({ is })), ...world.lines.flatMap((_, line) => OF_A_LINE.map((is) => ({ is, line })))]
const said = (events: readonly Event[]): string => events.map((event) => ('line' in event ? `${event.is} ${event.line + 1}` : event.is)).join(' → ')

/** Compares the rule with the books: "asked" for each line. */
function wrong(world: World): string | null {
  const stands = designStands(factsOf(world))
  const rule = world.lines.map((line) => ['OLD', 'NONE'].includes(stands.lines.get(line.id)!.state))
  const books = mustAsk(world)
  return rule.every((asked, index) => asked === books[index]) ? null : `the rule asks ${JSON.stringify(rule)}, the books ${JSON.stringify(books)}: ${JSON.stringify([...stands.lines.values()].map(({ state, than }) => [state, than]))}`
}

describe('the print is silent only about what was chosen or approved after the last change', () => {
  it('every order of the events, for orders of one, two and three lines', { timeout: 120_000 }, () => {
    let seen = 0
    const walk = (world: World, events: readonly Event[], left: number): void => {
      seen += 1
      const problem = wrong(world)
      if (problem) throw new Error(`${said(events)}: ${problem}`)
      if (left === 0) return
      for (const event of eventsOf(world)) {
        const next = play(world, event)
        if (next) walk(next, [...events, event], left - 1)
      }
    }
    for (const [lines, deep] of [[1, 6], [2, 5], [3, 4]] as const) walk(start(lines), [], deep)
    expect(seen).toBeGreaterThan(100_000)
  })
  it('long stories too: fifteen events in a row', { timeout: 120_000 }, () => {
    // The same numbers each time: a story that fails can be told again.
    let seed = 20261224
    const next = (below: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * below))
    for (let story = 0; story < 20_000; story += 1) {
      let world = start(1 + (story % 3))
      const events: Event[] = []
      for (let step = 0; step < 15; step += 1) {
        const all = eventsOf(world)
        const event = all[next(all.length)]!
        const after = play(world, event)
        if (!after) continue
        world = after
        events.push(event)
        const problem = wrong(world)
        if (problem) throw new Error(`${said(events)}: ${problem}`)
      }
    }
  })
})
