import { describe, expect, it } from 'vitest'
import { designStands, type DesignFacts, type Keys, type Question, type SaidOnIt, type ShownDesign } from './fresh'

/**
 * The rule against a world that keeps its own books. The world plays the events that can happen to an order, one after the other, and writes down for each line
 * when something last changed and when a person or the customer last chose or approved what it prints. The rule sees only what the database would show.
 */
type Event =
  | { readonly is: 'ASK' | 'ASK_AGAIN' | 'ASK_SHOWN' | 'YES' | 'NO' | 'BACK' | 'UNDO' | 'WITHDRAW' | 'REMOVE' | 'PICTURE' | 'ADD' | 'PRINT' | 'BACK_OLDER' | 'ASK_OLDER' }
  | { readonly is: 'CHOOSE' | 'KEEP' | 'NOTHING' | 'BY_HAND' | 'DRAWING_BY_HAND' | 'PICTURE_BY_HAND' | 'FROM_CUSTOMER' | 'SEVERAL_BY_HAND' | 'SEVERAL_FROM_CUSTOMER' | 'WHICH' | 'ASK_SENT' | 'CHOOSE_OLDER' | 'PICTURE_OF_LINE' | 'ASK_LINE' | 'PRODUCT'; readonly line: number }

interface Line {
  id: string
  product: number
  addedAt: number
  productAt: number | null
  shows: { fileId: string; keys: Keys; at: number | null; page: { of: Keys; product: string } | null; several: boolean; seen: SaidOnIt[] } | null
  chosenAt: number | null
  own: string[]
  /** The designs that were put on it, by what is in them. */
  designs: { keys: string[]; since: number }[]
  /** The files that the customer sent for it, which nobody made its design. */
  sent: string[]
}
interface World {
  time: number
  names: number
  lines: Line[]
  questions: (Omit<Question, 'files' | 'answer' | 'at'> & { answer: Question['answer']; at: number; files: { id: string; keys: Keys; from: Keys; goneAt: number | null; prints: true; picture: boolean }[]; withdrawn: boolean; /** Their yes came then, and was taken back at `at`. */ yesAt?: number })[]
  picture: { id: string; keys: Keys; from: Keys; at: number; /** It is a page that was taken out of a drawing. */ page: boolean } | null
  printed: { at: number; files: Keys[] }[]
  history: Happened[]
}
/** What the books read: every event with its time, and what it was about. */
type Happened = { readonly at: number } & (
  | { readonly is: 'ASK'; readonly question: string; readonly line: number | null; readonly contents: readonly string[]; /** The lines whose designs these are copies of; null: the order's. */ readonly of: readonly (readonly number[] | null)[]; /** One of them, the design of a line, was the picture of the order. */ readonly pictured: boolean }
  | { readonly is: 'YES' | 'NO' | 'REMOVE'; readonly question: string }
  | { readonly is: 'ADD' }
  | { readonly is: 'PICTURE'; readonly content: string; readonly of: readonly number[] | null }
  | { readonly is: 'PRINT'; readonly contents: readonly string[] }
  | { readonly is: 'PUT'; readonly line: number; readonly content: string; readonly of: string | null; /** The customer sent it. */ readonly nobody?: true; /** Several pages. */ readonly several?: true; /** A page of the design that is on the line. */ readonly ofOwn?: true; /** When that design was put there. */ readonly since?: number }
  | { readonly is: 'KEEP' | 'NOTHING' | 'PRODUCT'; readonly line: number }
)

const start = (lines: number): World => ({
  time: lines,
  names: 0,
  lines: Array.from({ length: lines }, (_, index) => ({ id: `line-${index}`, product: 0, addedAt: index + 1, productAt: null, shows: null, chosenAt: null, own: [], designs: [], sent: [] })),
  questions: [],
  picture: null,
  printed: [],
  history: Array.from({ length: lines }, (_, index) => ({ is: 'ADD' as const, at: index + 1 })),
})
const copyOf = (world: World): World => ({
  ...world,
  lines: world.lines.map((line) => ({ ...line, own: [...line.own], designs: [...line.designs], sent: [...line.sent], shows: line.shows && { ...line.shows, seen: [...line.shows.seen] } })),
  questions: world.questions.map((question) => ({ ...question, files: question.files.map((file) => ({ ...file })) })),
  printed: [...world.printed],
  history: [...world.history],
})
const productOf = (line: Line): string => `${line.id}/${line.product}`
const factsOf = (world: World): DesignFacts => ({
  questions: world.questions.filter((question) => !question.withdrawn).reverse(),
  picture: world.picture,
  printed: world.printed,
  lines: world.lines.map((line) => ({ id: line.id, product: productOf(line), addedAt: line.addedAt, productAt: line.productAt, shows: line.shows as ShownDesign | null, chosenAt: line.chosenAt, own: line.own, designs: line.designs, cameFor: [...line.own, ...line.sent] })),
})

/** The event on a copy of the world; null: it cannot happen now. */
function play(before: World, event: Event): World | null {
  const world = copyOf(before)
  const at = (world.time += 1)
  const name = (kind: string) => `${kind}${(world.names += 1)}`
  const standing = world.questions.filter((question) => !question.withdrawn)
  const last = standing.at(-1) ?? null
  const ask = (line: number | null, contents: readonly string[], answer: 'WAITS' | 'YES', from: readonly (string | null)[] = []) => {
    const id = name('q')
    const pictured = contents.map((_, index) => from[index] !== undefined && from[index] !== null && ((world.picture?.id === from[index] && !world.picture.page) || world.lines.some((one) => one.sent.includes(from[index]!))))
    world.questions.push({ id, line: line === null ? null : world.lines[line]!.id, answer, askedAt: at, at, files: contents.map((content, index) => ({ id: name('f'), keys: [content], from: [from[index] ?? name('new')], goneAt: null, prints: true as const, picture: pictured[index]! })), withdrawn: false })
    world.history.push({ is: 'ASK', at, question: id, line, contents, of: contents.map((_, index) => (from[index] ? world.lines.flatMap((one, place) => (one.own.includes(from[index]!) || one.sent.includes(from[index]!) ? [place] : [])) : null)), pictured: pictured.includes(true) })
    if (answer === 'YES') world.history.push({ is: 'YES', at, question: id })
    return world
  }
  const answer = (value: 'YES' | 'NO') => {
    last!.answer = value
    last!.at = at
    world.history.push({ is: value, at, question: last!.id })
    return world
  }
  const line = 'line' in event ? world.lines[event.line] : undefined
  if ('line' in event && !line) return null
  const stands = designStands(factsOf(before))
  const saidNow = (index: number, kept = false): SaidOnIt => { const { token, question } = stands.lines.get(world.lines[index]!.id)!; return { token, question, at, kept } }
  switch (event.is) {
    case 'ASK':
      return last?.answer === 'WAITS' ? null : ask(null, [name('drawing')], 'WAITS')
    case 'ASK_AGAIN': {
      const drawing = standing.findLast((question) => question.files.some((file) => file.keys[0]!.startsWith('drawing') && file.goneAt === null))
      return last?.answer === 'WAITS' || !drawing ? null : ask(null, [drawing.files[0]!.keys[0]!], 'WAITS')
    }
    case 'ASK_SHOWN': {
      const shown = [...world.lines.flatMap((one) => (one.shows ? [[one.shows.keys[0]!, one.shows.fileId] as const] : [])), ...(world.picture ? [[world.picture.keys[0]!, world.lines.some((one) => one.own.includes(world.picture!.from[0]!)) ? world.picture.from[0]! : null] as const] : [])]
      return last?.answer === 'WAITS' || shown.length === 0 ? null : ask(null, shown.map(([content]) => content), 'WAITS', shown.map(([, from]) => from))
    }
    case 'YES':
    case 'NO':
      return last?.answer === 'WAITS' ? answer(event.is) : null
    case 'BACK':
      if (last?.answer !== 'YES') return null
      last.yesAt = last.at
      return answer('NO')
    case 'UNDO': {
      // The last yes that was taken back counts again, while nobody asked them anew: as if it had never been taken back.
      const back = standing.filter((question) => question.yesAt !== undefined).sort((a, b) => b.at - a.at)[0]
      if (!back || standing.some((question) => question.askedAt > back.at)) return null
      world.history = world.history.filter((event) => !(event.is === 'NO' && event.question === back.id))
      Object.assign(back, { answer: 'YES', at: back.yesAt, yesAt: undefined })
      return world
    }
    case 'BACK_OLDER': {
      const older = standing.slice(0, -1).findLast((question) => question.answer === 'YES')
      if (!older) return null
      Object.assign(older, { yesAt: older.at, answer: 'NO', at })
      world.history.push({ is: 'NO', at, question: older.id })
      return world
    }
    case 'ASK_OLDER': {
      // The drawing before the last one, asked again: the same file of the same place.
      const older = standing.slice(0, -1).findLast((question) => question.line === null && question.files.some((file) => /^(drawing|sent)/.test(file.keys[0]!) && !last!.files.some((other) => other.keys[0] === file.keys[0])))
      const file = older?.files.find((one) => /^(drawing|sent)/.test(one.keys[0]!))
      return last?.answer === 'WAITS' || !file ? null : ask(null, [file.keys[0]!], 'WAITS', [world.lines.some((one) => one.sent.includes(file.from[0]!)) ? file.from[0]! : null])
    }
    case 'ASK_SENT': {
      if (last?.answer === 'WAITS') return null
      const [id, content] = [name('r'), name('sent')]
      line!.sent.push(id)
      return ask(null, [content], 'WAITS', [id])
    }
    case 'WITHDRAW':
      if (last?.answer !== 'WAITS') return null
      last.withdrawn = true
      return world
    case 'REMOVE':
      if (!last?.files.some((file) => file.goneAt === null)) return null
      for (const file of last.files) file.goneAt ??= at
      world.history.push({ is: 'REMOVE', at, question: last.id })
      return world
    case 'PICTURE': {
      const content = name('picture')
      world.picture = { id: name('p'), keys: [content], from: [name('new')], at, page: false }
      world.history.push({ is: 'PICTURE', at, content, of: null })
      return world
    }
    case 'PICTURE_OF_LINE': {
      if (!line!.shows) return null
      const from = line!.shows.fileId
      world.picture = { id: from, keys: line!.shows.keys, from: [from], at, page: line!.shows.page !== null }
      world.history.push({ is: 'PICTURE', at, content: line!.shows.keys[0]!, of: [event.line] })
      return world
    }
    case 'ADD':
      if (world.lines.length >= 3) return null
      world.lines.push({ id: `line-${world.lines.length}`, product: 0, addedAt: at, productAt: null, shows: null, chosenAt: null, own: [], designs: [], sent: [] })
      world.history.push({ is: 'ADD', at })
      return world
    case 'PRINT': {
      if (stands.approved.length === 0) return null
      const files = standing.flatMap((question) => question.files).filter((file) => stands.approved.includes(file.id)).map((file) => file.keys)
      world.printed.push({ at, files })
      world.history.push({ is: 'PRINT', at, contents: files.map((keys) => keys[0]!) })
      return world
    }
    case 'CHOOSE_OLDER':
    case 'CHOOSE': {
      const offer = stands.offers.get(line!.id)!.find(({ older }) => older === (event.is === 'CHOOSE_OLDER'))
      const from = standing.flatMap((question) => question.files).find((file) => file.id === offer?.fileId)
      if (!from) return null
      const content = name('page')
      line!.shows = { fileId: name('file'), keys: [content], at, page: { of: from.keys, product: productOf(line!) }, several: false, seen: [saidNow(event.line)] }
      const design = line!.designs.findLast((one) => one.keys.includes(from.keys[0]!))
      line!.own.push(line!.shows.fileId)
      line!.chosenAt = at
      world.history.push({ is: 'PUT', at, line: event.line, content, of: from.keys[0]!, ...(design ? { ofOwn: true, since: design.since } : {}) })
      return world
    }
    case 'KEEP': {
      const word = standing.findLast((question) => question.line === null || question.line === line!.id)
      if (!line!.shows || line!.shows.several || (word && word.answer !== 'YES') || stands.lines.get(line!.id)!.last === 'NO') return null
      line!.shows.seen.push(saidNow(event.line, true))
      line!.chosenAt = at
      if (line!.shows.page) line!.shows.page = { ...line!.shows.page, product: productOf(line!) }
      world.history.push({ is: 'KEEP', at, line: event.line })
      return world
    }
    case 'NOTHING':
      if (!line!.shows) return null
      line!.shows = null
      world.history.push({ is: 'NOTHING', at, line: event.line })
      return world
    case 'WHICH': {
      const { which, than, last: word } = stands.lines.get(line!.id)!
      if (!which || !(than === 'WHICH' || (word !== 'WAITS' && word !== 'NO'))) return null
      const from = line!.shows!
      const content = name('page')
      line!.shows = { fileId: name('file'), keys: [content], at, page: { of: [...from.keys, from.fileId], product: productOf(line!) }, several: false, seen: [saidNow(event.line)] }
      line!.own.push(line!.shows.fileId)
      line!.chosenAt = at
      world.history.push({ is: 'PUT', at, line: event.line, content, of: from.keys[0]!, ofOwn: true, since: line!.designs.findLast((one) => one.keys.includes(from.keys[0]!))!.since })
      return world
    }
    case 'SEVERAL_FROM_CUSTOMER':
    case 'FROM_CUSTOMER': {
      const content = name('logo')
      const several = event.is === 'SEVERAL_FROM_CUSTOMER'
      line!.shows = { fileId: name('file'), keys: [content], at: null, page: null, several, seen: [] }
      line!.own.push(line!.shows.fileId)
      line!.designs.push({ keys: [content], since: at })
      world.history.push({ is: 'PUT', at, line: event.line, content, of: null, nobody: true, ...(several ? { several } : {}) })
      return world
    }
    case 'DRAWING_BY_HAND':
    case 'PICTURE_BY_HAND':
    case 'SEVERAL_BY_HAND':
    case 'BY_HAND': {
      // The whole drawing that was asked, put on one line by hand: it is that line's design, and still a drawing of the order.
      const drawing = standing.flatMap((question) => question.files).findLast((file) => file.keys[0]!.startsWith('drawing'))
      const same = event.is === 'DRAWING_BY_HAND' ? drawing : world.picture
      const fresh = event.is === 'BY_HAND' || event.is === 'SEVERAL_BY_HAND'
      const several = event.is === 'SEVERAL_BY_HAND'
      if (!fresh && !same) return null
      const content = fresh ? name('hand') : same!.keys[0]!
      line!.shows = { fileId: name('file'), keys: [content], at, page: null, several, seen: [] }
      line!.own.push(line!.shows.fileId)
      line!.designs.push({ keys: [content], since: at })
      line!.chosenAt = at
      world.history.push({ is: 'PUT', at, line: event.line, content, of: null, ...(several ? { several } : {}) })
      return world
    }
    case 'ASK_LINE':
      return line!.shows ? ask(event.line, [line!.shows.keys[0]!], 'YES', [line!.shows.fileId]) : null
    case 'PRODUCT':
      line!.product += 1
      line!.productAt = at
      world.history.push({ is: 'PRODUCT', at, line: event.line })
      return world
  }
}

/** The books: which lines must be asked about, from the history alone. A question that was withdrawn never was, and of the pictures of the order only the one it has counts. */
function mustAsk(world: World): boolean[] {
  interface Book { content: string | null; of: string | null; forProduct: boolean; changed: number; chosen: number; /** When it was added, or got another product. */ self: number; printed: number; paper: readonly string[]; /** The paper still shows the last word. */ onPaper: boolean; /** What it printed was made the picture of the order. */ pictured: boolean; /** A person of the office put a design of its own on it, or chose a page of it. */ byHand: boolean; /** It has several pages, and nobody said which. */ several: boolean; /** A person said that it stays. */ kept: boolean; ofOwn: boolean; since: number; /** When a person put it there as it is, or kept it. */ word: number; /** They said no to what it prints, or took their yes back, and no yes since. */ refused: boolean }
  interface Asked { id: string; line: number | null; contents: readonly string[]; of: readonly (readonly number[] | null)[]; pictured: boolean; yesAt: number; answer: 'WAITS' | 'YES' | 'NO'; /** The order got another picture since they were asked; `of`: it is the design of these lines alone. */ pictureSince: { readonly of: readonly number[] | null } | null; removed: boolean }
  const withdrawn = new Set(world.questions.filter((question) => question.withdrawn).map((question) => question.id))
  const picture = world.history.findLast((event) => event.is === 'PICTURE')
  const lines: Book[] = []
  const questions: Asked[] = []
  const about = (question: Asked, index: number) => (question.line !== null ? question.line === index : question.of.some((of) => of === null || of.includes(index)) ||
    // The design of another line that is the picture of the order: it is all that a line without a design of its own has.
    (question.pictured && !lines[index]!.byHand))
  /** With a drawing that came for this line, or for none: another line's says nothing about it. */
  const aboutItself = (question: Asked, index: number) => (question.line !== null ? question.line === index : question.of.some((of) => of === null || of.includes(index)))
  /** The newest of their yes that holds for this line; only where there is none about the line itself, the one to another line's drawing. */
  const yesOf = (index: number) => questions.findLast((one) => one.answer === 'YES' && aboutItself(one, index)) ?? questions.findLast((one) => one.answer === 'YES' && one.line === null && (one.pictured || one.of.includes(null)))
  /** A page of a drawing that is older than that yes: chosen by a person, and still to be said. */
  const isOlder = (line: Book, index: number) => {
    // Its own design: what they said about this very line, unless it came after that.
    const yes = line.ofOwn ? questions.findLast((one) => one.answer === 'YES' && aboutItself(one, index)) : yesOf(index)
    if (line.ofOwn) return yes !== undefined && !yes.contents.includes(line.of!) && !yes.contents.includes(line.content!) && line.since < yes.yesAt
    const newest = questions.findLast((one) => one.contents.includes(line.of!) || one.contents.includes(line.content!))
    return yes !== undefined && !yes.contents.includes(line.of!) && !yes.contents.includes(line.content!) && (newest === undefined || questions.indexOf(newest) < questions.indexOf(yes) || newest.answer !== 'YES')
  }
  /** The newest yes for it is to something else, and came after a person put or kept what it prints. */
  const isOvertaken = (line: Book, index: number) => {
    const yes = line.byHand ? questions.findLast((one) => one.answer === 'YES' && aboutItself(one, index)) : yesOf(index)
    return yes !== undefined && !yes.contents.includes(line.content!) && !(line.of !== null && yes.contents.includes(line.of)) && (line.of === null || isOlder(line, index)) && yes.yesAt > line.word
  }
  const showsLast = (paper: readonly string[], last: Asked | undefined) => last !== undefined && last.answer !== 'NO' && !last.removed && last.contents.every((content) => paper.includes(content))
  /** Asked, or answered yes: what it shows is chosen by that, everything else is older than it. */
  const word = (question: Asked, at: number) =>
    lines.forEach((line, index) => {
      if (!about(question, index)) return
      // Another picture since they were asked, or the drawing was taken away: the yes was for before.
      const newer = question.pictureSince !== null && (question.pictureSince.of?.includes(index) ?? true)
      const counts = (!newer || (picture?.is === 'PICTURE' && picture.content === line.content)) && !question.removed
      const shown = line.content !== null && (question.contents.includes(line.content) || (line.of !== null && line.forProduct && question.contents.includes(line.of)))
      if (!shown || question.removed) line.changed = at
      else if (counts) line.chosen = at
      line.onPaper = !newer && !question.removed && line.printed > line.self && question.contents.every((content) => line.paper.includes(content))
    })
  const changed = (line: Book, at: number) => Object.assign(line, { changed: at, onPaper: false })
  for (const event of world.history) {
    if (('question' in event && withdrawn.has(event.question)) || (event.is === 'PICTURE' && event !== picture)) continue
    const { at } = event
    const question = 'question' in event ? questions.find((one) => one.id === event.question) : undefined
    // What the order began with is no change; a line that comes after a question is not in it.
    if (event.is === 'ADD') lines.push({ content: null, of: null, forProduct: true, changed: questions.some((one) => one.of.includes(null) || (one.line === null && one.pictured)) ? at : 0, chosen: 0, self: at, printed: 0, paper: [], onPaper: false, pictured: false, byHand: false, several: false, kept: false, ofOwn: false, since: 0, word: 0, refused: false })
    else if (event.is === 'PICTURE') {
      questions.forEach((one) => { if (!one.contents.includes(event.content)) one.pictureSince = { of: event.of } })
      lines.forEach((line, index) => {
        // The design of another line is no news. What this line prints already changes nothing about it, but the paper is older.
        if ((event.of !== null && !event.of.includes(index)) || questions.findLast((one) => about(one, index))?.contents.includes(event.content)) return
        if (line.content !== event.content) changed(line, at)
        else Object.assign(line, { onPaper: false, pictured: true })
      })
    } else if (event.is === 'PRINT')
      // The paper shows a line only what the last word about it was about: of a page that was asked by itself since, the whole drawing says nothing.
      lines.forEach((line, index) => Object.assign(line, { printed: at, paper: event.contents, onPaper: showsLast(event.contents, questions.findLast((one) => about(one, index))) }))
    else if (event.is === 'ASK') {
      questions.push({ id: event.question, line: event.line, contents: event.contents, of: event.of, pictured: event.pictured, yesAt: 0, answer: 'WAITS', pictureSince: null, removed: false })
      word(questions.at(-1)!, at)
    } else if (event.is === 'YES') {
      Object.assign(question!, { answer: 'YES', yesAt: at })
      for (const line of lines) if (line.content !== null && (question!.contents.includes(line.content) || (line.of !== null && question!.contents.includes(line.of)))) line.refused = false
      word(question!, at)
    } else if (event.is === 'NO') {
      question!.answer = 'NO'
      lines.forEach((line, index) => {
        const last = questions.findLast((one) => about(one, index))
        // An older yes that is taken back: it changes the line that prints this very drawing, and the one whose last own word it was, when it prints nothing that they were asked about since.
        const showsIt = (one: Asked | undefined) => one !== undefined && line.content !== null && (one.contents.includes(line.content) || (line.of !== null && one.contents.includes(line.of)))
        const newestWithIt = questions.findLast((one) => one.answer !== 'WAITS' && showsIt(one)) === question
        const ownWord = questions.findLast((one) => aboutItself(one, index)) === question && !showsIt(last)
        if (newestWithIt) line.refused = true
        if (last === question || newestWithIt || (ownWord && !line.byHand)) changed(line, at)
      })
    } else if (event.is === 'REMOVE') {
      question!.removed = true
      lines.forEach((line, index) => questions.findLast((one) => about(one, index)) === question && changed(line, at))
    } else if ('line' in event) {
      const line = lines[event.line]!
      // A file of the customer that comes after somebody chose, or was asked: it took the place of what they meant.
      if (event.is === 'PUT' && event.nobody && (line.chosen > 0 || line.pictured || questions.some((one) => about(one, event.line)))) line.changed = at
      if (event.is === 'PUT') Object.assign(line, { content: event.content, of: event.of, forProduct: true, chosen: event.nobody ? 0 : at, byHand: !event.nobody && (event.of === null || event.ofOwn === true), several: event.several === true, kept: false, ofOwn: event.ofOwn === true, since: event.since ?? 0, word: event.of === null ? at : 0, refused: false })
      else if (event.is === 'KEEP') Object.assign(line, { chosen: at, forProduct: true, kept: true, word: at, refused: false })
      else if (event.is === 'NOTHING') {
        Object.assign(line, { content: null, of: null, byHand: false })
        // Without a design of its own, the last word about it can be another one: does the paper show that one?
        const last = questions.findLast((one) => about(one, event.line))
        line.onPaper = last !== undefined && showsLast(line.paper, last) && line.printed > line.self && !(last.pictureSince !== null && (last.pictureSince.of?.includes(event.line) ?? true) && line.printed < picture!.at)
      }
      else Object.assign(changed(line, at), { self: at, forProduct: false })
    }
  }
  return lines.map((line, index) => (line.content !== null ? line.several || line.refused || isOvertaken(line, index) || line.changed > line.chosen || (line.of !== null && !line.kept && isOlder(line, index)) : questions.some((one) => one.answer === 'YES' && about(one, index)) && !line.onPaper))
}

const GLOBAL = ['ASK', 'ASK_AGAIN', 'ASK_SHOWN', 'YES', 'NO', 'BACK', 'UNDO', 'WITHDRAW', 'REMOVE', 'PICTURE', 'ADD', 'PRINT', 'BACK_OLDER', 'ASK_OLDER'] as const
const OF_A_LINE = ['CHOOSE', 'KEEP', 'NOTHING', 'BY_HAND', 'DRAWING_BY_HAND', 'PICTURE_BY_HAND', 'FROM_CUSTOMER', 'SEVERAL_BY_HAND', 'SEVERAL_FROM_CUSTOMER', 'WHICH', 'ASK_SENT', 'CHOOSE_OLDER', 'PICTURE_OF_LINE', 'ASK_LINE', 'PRODUCT'] as const
const eventsOf = (world: World): Event[] => [...GLOBAL.map((is) => ({ is })), ...world.lines.flatMap((_, line) => OF_A_LINE.map((is) => ({ is, line })))]
const said = (events: readonly Event[]): string => events.map((event) => ('line' in event ? `${event.is} ${event.line + 1}` : event.is)).join(' → ')

/** What the window may do, from the world itself: filled in is only the last word about a line, and what is older than their newest yes for it is called so. */
function wrongOffer(world: World): string | null {
  const standing = world.questions.filter((question) => !question.withdrawn)
  const homes = (from: Keys) => world.lines.flatMap((line, index) => ([...line.own, ...line.sent].some((id) => from.includes(id)) ? [index] : []))
  const offers = [...designStands(factsOf(world)).offers.values()]
  for (const [index, line] of world.lines.entries()) {
    const isIts = (from: Keys) => homes(from).length === 0 || homes(from).includes(index)
    const about = standing.filter((question) => (question.line !== null ? question.line === line.id : question.files.some((file) => isIts(file.from))))
    for (const offer of offers[index]!) {
      const question = standing.find((one) => one.files.some((file) => file.id === offer.fileId))!
      const newer = about.filter((one) => standing.indexOf(one) > standing.indexOf(question))
      const { picture } = world
      if (question.answer !== 'YES') return `line ${index + 1} is offered what has no yes`
      if (offer.older !== newer.some((one) => one.answer === 'YES')) return `line ${index + 1}: older is ${offer.older}`
      if (offer.fill && (about.at(-1) !== question || (picture && picture.at > question.askedAt && isIts(picture.from) && !question.files.some((file) => file.keys.some((key) => picture.keys.includes(key)))))) return `line ${index + 1} is filled in with something older`
    }
    // A door to the newest yes about this line, while it is their last word about it and its file is there.
    const last = about.at(-1)
    if (last?.answer === 'YES' && last.files.some((file) => file.goneAt === null) && !offers[index]!.some((offer) => last.files.some((file) => file.id === offer.fileId)) && last.files.some((file) => file.goneAt === null && (last.line === line.id || isIts(file.from)))) return `line ${index + 1} is not offered the last yes`
  }
  return null
}

/** Compares the rule with the books: "asked" for each line. */
function wrong(world: World): string | null {
  const stands = designStands(factsOf(world))
  const rule = world.lines.map((line) => ['OLD', 'NONE'].includes(stands.lines.get(line.id)!.state))
  const books = mustAsk(world)
  const offer = wrongOffer(world)
  if (offer) return offer
  return rule.every((asked, index) => asked === books[index]) ? null : `the rule asks ${JSON.stringify(rule)}, the books ${JSON.stringify(books)}: ${JSON.stringify([...stands.lines.values()].map(({ state, than }) => [state, than]))}`
}

describe('the print is silent only about what was chosen or approved after the last change', () => {
  it('every order of the events, for orders of one, two and three lines', { timeout: 300_000 }, () => {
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
    for (const [lines, deep] of [[1, 5], [2, 4], [3, 4]] as const) walk(start(lines), [], deep)
    expect(seen).toBeGreaterThan(100_000)
  })
  it('long stories too: fifteen events in a row', { timeout: 300_000 }, () => {
    // The same numbers each time: a story that fails can be told again.
    let seed = 20261224
    const next = (below: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * below))
    for (let story = 0; story < 40_000; story += 1) {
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
  it('the stories that a longer walk (seven events, 14 million orders of them) found once', () => {
    const one = { line: 0 }
    const stories: readonly (readonly Event[])[] = [
      // Chosen while they were asked, and the question was withdrawn: the time of the choice counts.
      [{ is: 'ASK' }, { is: 'YES' }, { is: 'CHOOSE', ...one }, { is: 'ASK_SHOWN' }, { is: 'PICTURE' }, { is: 'CHOOSE', ...one }, { is: 'WITHDRAW' }],
      [{ is: 'ASK' }, { is: 'YES' }, { is: 'CHOOSE', ...one }, { is: 'ASK_SHOWN' }, { is: 'PICTURE_OF_LINE', ...one }, { is: 'CHOOSE', ...one }, { is: 'WITHDRAW' }],
      [{ is: 'ASK' }, { is: 'YES' }, { is: 'CHOOSE', ...one }, { is: 'ASK_SHOWN' }, { is: 'PRODUCT', ...one }, { is: 'CHOOSE', ...one }, { is: 'WITHDRAW' }],
      [{ is: 'ASK' }, { is: 'YES' }, { is: 'DRAWING_BY_HAND', ...one }, { is: 'ASK_SHOWN' }, { is: 'NO' }, { is: 'PRINT' }, { is: 'NOTHING', ...one }],
      [{ is: 'ASK' }, { is: 'YES' }, { is: 'DRAWING_BY_HAND', ...one }, { is: 'ASK_SHOWN' }, { is: 'PICTURE' }, { is: 'CHOOSE', ...one }, { is: 'YES' }],
    ]
    // A product with a design of its own, added after the picture that nobody was asked about, gets a page of another one's drawing: chosen once, asked no more.
    const third = { line: 2 }
    const added: readonly Event[] = [{ is: 'ASK_SENT', line: 0 }, { is: 'PICTURE' }, { is: 'ADD' }, { is: 'YES' }, { is: 'PICTURE_BY_HAND', ...third }, { is: 'CHOOSE', ...third }]
    // A new picture, and then a question about another product's drawing: that says nothing about the page that was chosen before the picture.
    const other: readonly Event[] = [{ is: 'SEVERAL_FROM_CUSTOMER', line: 0 }, { is: 'ADD' }, { is: 'WHICH', line: 0 }, { is: 'PICTURE' }, { is: 'ASK_SENT', line: 1 }]
    for (const [lines, story] of [...[...stories, other].map((story) => [1, story] as const), [2, added] as const]) {
      let world = start(lines)
      story.forEach((event, index) => {
        world = play(world, event)!
        expect(wrong(world), said(story.slice(0, index + 1))).toBeNull()
      })
    }
  })
  it('the design of one line that is the picture of the order: its pages are offered, a line without a design is asked about, one with a design of its own is not', () => {
    const asked = (picture: boolean): Question => ({ id: 'q', line: null, answer: 'YES', askedAt: 10, at: 11, files: [{ id: 'copy', keys: ['x'], from: ['copy', 'suit'], goneAt: null, prints: true, picture }] })
    const line = (id: string, shows: ShownDesign | null) => ({ id, product: id, addedAt: 1, productAt: null, shows, chosenAt: shows?.at ?? null, own: shows ? [shows.fileId] : [], designs: shows ? [{ keys: shows.keys, since: 2 }] : [], cameFor: shows ? [shows.fileId] : [] })
    const design = (fileId: string, key: string, at: number | null): ShownDesign => ({ fileId, keys: [key], at, page: null, several: false, seen: [] })
    const facts = (picture: boolean): DesignFacts => ({ questions: [asked(picture)], picture: null, printed: [], lines: [line('suit-line', design('suit', 'x', 2)), line('gloves', null), line('boots', design('boots', 'y', 3)), line('sent', design('sent', 'z', null))] })
    const statesOf = (picture: boolean) => { const { lines, offers } = designStands(facts(picture)); return { states: [...lines.values()].map(({ state, than }) => than ?? state), offered: [...offers.values()].map((some) => some.map(({ fileId }) => fileId)) } }
    expect(statesOf(true)).toEqual({ states: ['FRESH', 'NONE', 'FRESH', 'NOBODY'], offered: [['copy'], ['copy'], ['copy'], ['copy']] })
    // Only the design of that line: it says nothing about the others.
    expect(statesOf(false)).toEqual({ states: ['FRESH', 'QUIET', 'FRESH', 'FRESH'], offered: [['copy'], [], [], []] })
  })
  it('what each line can get: its own drawing while its yes stands, filled in only while it is the last word about it, and called older after a newer yes', () => {
    const line = (id: string) => ({ id, product: id, addedAt: 1, productAt: null, shows: null, chosenAt: null, own: [], designs: [], cameFor: [`id:${id}.pdf`] })
    const asked = (id: string, file: string, askedAt: number, answer: Question['answer'] = 'YES', of: string | null = null): Question => ({ id, line: of, answer, askedAt, at: askedAt + 1, files: [{ id: `copy-${id}`, keys: [file], from: [`copy-${id}`, `id:${file}`], goneAt: null, prints: true, picture: true }] })
    const of = (questions: readonly Question[], picture: DesignFacts['picture'] = null) => Object.fromEntries([...designStands({ questions, picture, printed: [], lines: [line('suit'), line('gloves')] }).offers].map(([id, offers]) => [id, offers.map(({ fileId, older, fill }) => `${fileId}${older ? ' older' : ''}${fill ? ' filled in' : ''}`)]))
    const [suit, gloves, order] = [asked('suit', 'suit.pdf', 10), asked('gloves', 'gloves.pdf', 20), asked('order', 'order.pdf', 5)]
    // Two drawings, each for its own product. The newest picture of the order can show the other product too: a person looks.
    expect(of([gloves, suit])).toEqual({ suit: ['copy-suit filled in', 'copy-gloves'], gloves: ['copy-gloves filled in'] })
    // One drawing for the order before them: the product that got none of its own still has it.
    expect(of([suit, order])).toEqual({ suit: ['copy-suit filled in', 'copy-order older'], gloves: ['copy-order', 'copy-suit'] })
    // A new drawing of the order after them.
    expect(of([asked('new', 'new.pdf', 30), gloves, suit])).toEqual({ suit: ['copy-new', 'copy-suit older'], gloves: ['copy-new', 'copy-gloves older'] })
    for (const answer of ['WAITS', 'NO'] as const) expect(of([asked('new', 'new.pdf', 30, answer), gloves, suit]), answer).toEqual({ suit: ['copy-suit'], gloves: ['copy-gloves'] })
    // The order's new picture, before anybody was asked. When it is one of the two again, it is news for nobody.
    const picture = (id: string) => ({ id, keys: [id], from: [`id:${id}`], at: 30 })
    expect(of([gloves, suit], picture('new.pdf'))).toEqual({ suit: ['copy-suit', 'copy-gloves'], gloves: ['copy-gloves'] })
    expect(of([gloves, suit], picture('suit.pdf'))).toEqual(of([gloves, suit]))
    // Asked about one line alone: nothing for the other one.
    expect(of([asked('new', 'new.pdf', 30, 'YES', 'gloves'), gloves, suit])).toMatchObject({ suit: ['copy-suit filled in', 'copy-gloves'] })
    // Their last word to it was no.
    expect(of([asked('again', 'suit.pdf', 30, 'NO'), gloves, suit])).toMatchObject({ suit: [] })
  })
  it('a page of a design that the customer sent after the yes to the picture of the order: chosen once, asked no more', () => {
    const [first, second] = [{ line: 0 }, { line: 1 }]
    const story: readonly Event[] = [{ is: 'BY_HAND', ...first }, { is: 'PICTURE_OF_LINE', ...first }, { is: 'ASK_SHOWN' }, { is: 'YES' }, { is: 'SEVERAL_FROM_CUSTOMER', ...second }, { is: 'WHICH', ...second }, { is: 'ASK_SHOWN' }, { is: 'YES' }]
    let world = start(2)
    const states = story.map((event) => {
      world = play(world, event)!
      expect(wrong(world), said([event])).toBeNull()
      return designStands(factsOf(world)).lines.get('line-1')!.state
    })
    expect(states).toEqual(['QUIET', 'QUIET', 'QUIET', 'NONE', 'OLD', 'FRESH', 'FRESH', 'FRESH'])
  })
  it('the picture of the order is another product\'s drawing: a page that a person chooses of the customer\'s own design is not asked about a second time', () => {
    const [suit, gloves] = [{ line: 0 }, { line: 1 }]
    for (const between of [[{ is: 'ASK_SENT', ...suit }], [{ is: 'ASK_SENT', ...suit }, { is: 'YES' }], [{ is: 'PICTURE' }, { is: 'ASK_SENT', ...suit }]] as const) {
      const story: readonly Event[] = [{ is: 'SEVERAL_FROM_CUSTOMER', ...gloves }, { is: 'ASK_LINE', ...gloves }, ...between, { is: 'CHOOSE', ...gloves }]
      let world = start(2)
      story.forEach((event, index) => {
        world = play(world, event)!
        expect(wrong(world), said(story.slice(0, index + 1))).toBeNull()
      })
      expect(designStands(factsOf(world)).lines.get('line-1')!.state, said(story)).toBe('FRESH')
    }
  })
  it('a newer drawing had their yes, and then they are asked about the older one again: that is no yes to it', () => {
    const one = { line: 0 }
    const story: readonly Event[] = [{ is: 'ASK' }, { is: 'YES' }, { is: 'CHOOSE', ...one }, { is: 'ASK' }, { is: 'YES' }, { is: 'ASK_OLDER' }]
    let world = start(1)
    const states = story.map((event) => designStands(factsOf((world = play(world, event)!))).lines.get('line-0')!.state)
    expect(wrong(world)).toBeNull()
    expect(states).toEqual(['QUIET', 'NONE', 'FRESH', 'OLD', 'OLD', 'OLD'])
    // Their yes to it settles it: it is the newest again.
    expect(designStands(factsOf(play(world, { is: 'YES' })!)).lines.get('line-0')!.state).toBe('FRESH')
  })
  it('two people in the same moment: a choice that did not see the yes is not saved by its clock', () => {
    const [drawing, next] = ['a', 'b'].map((id) => ({ id, keys: [id], from: [id], goneAt: null, prints: true, picture: false }))
    const question = (id: string, file: typeof drawing, at: number): Question => ({ id, line: null, answer: 'YES', askedAt: at - 10, at, files: [file!] })
    const facts = (questions: readonly Question[], seen: readonly SaidOnIt[]): DesignFacts => ({
      questions,
      picture: null,
      printed: [],
      lines: [{ id: 'line', product: 'x', addedAt: 1, productAt: null, chosenAt: 105, own: ['p'], designs: [], cameFor: [], shows: { fileId: 'p', keys: ['p'], at: 105, page: { of: ['a'], product: 'x' }, several: false, seen } }],
    })
    const old = designStands(facts([question('one', drawing, 50)], [])).lines.get('line')!
    const chosen = [{ token: old.token, question: old.question, at: 105, kept: false }]
    expect(designStands(facts([question('one', drawing, 50)], chosen)).lines.get('line')!.state).toBe('FRESH')
    // The answer to the second question has the time 100, and was not in the state that the person saw at 105.
    expect(designStands(facts([question('two', next, 100), question('one', drawing, 50)], chosen)).lines.get('line')).toMatchObject({ state: 'OLD', than: 'YES' })
  })
})
