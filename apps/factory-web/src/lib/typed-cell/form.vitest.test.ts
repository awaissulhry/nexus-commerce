import { describe, expect, it } from 'vitest'
import { bothChanged, formHand, oneAnswer, rebased, type SameField } from './form'

interface Record_ {
  readonly name: string
  readonly city: string
  readonly code: string
  readonly roles: readonly string[]
}
const READ: Record_ = { name: 'Alfa', city: 'Prato', code: 'ALFA', roles: ['SUPPLIER'] }
/** The server keeps a code in capitals. */
const same: SameField<Record_> = (field, one, other) => (field === 'code' ? one.code.trim().toUpperCase() === other.code.trim().toUpperCase() : JSON.stringify(one[field]) === JSON.stringify(other[field]))
const page = (read = READ) => formHand<Record_>(read, null, same)

describe('a form over a record that others change too', () => {
  it('read again: what was typed stays, the rest follows', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.reads({ ...READ, city: 'Lucca', roles: ['SUPPLIER', 'CARRIER'] })
    expect(form.draft()).toEqual({ name: 'Alfa srl', city: 'Lucca', code: 'ALFA', roles: ['SUPPLIER', 'CARRIER'] })
    expect([form.both(), form.presses()]).toEqual([[], 'write'])
  })

  it('nothing typed: the form follows', () => {
    const form = page()
    form.reads({ ...READ, name: 'Beta' })
    expect([form.draft().name, form.both()]).toEqual(['Beta', []])
  })

  it('somebody else changed the same field: Save says so first and writes at the next press', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.reads({ ...READ, name: 'Alfa spa' })
    expect([form.draft().name, form.both()]).toEqual(['Alfa srl', ['name']])
    expect(form.presses()).toBe('told')
    expect(form.presses()).toBe('write')
    expect(form.draft().name).toBe('Alfa srl')
  })

  it('a third change after that is told again', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.reads({ ...READ, name: 'Alfa spa' })
    form.presses()
    form.reads({ ...READ, name: 'Alfa sas' })
    expect([form.presses(), form.presses()]).toEqual(['told', 'write'])
  })

  it('theirs taken: only the field they changed; the rest that was typed stays', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl', city: 'Pisa' })
    form.reads({ ...READ, name: 'Alfa spa' })
    form.presses()
    form.takesTheirs()
    expect([form.draft().name, form.draft().city, form.presses()]).toEqual(['Alfa spa', 'Pisa', 'write'])
  })

  it('both typed the same: nobody is asked', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.reads({ ...READ, name: 'Alfa srl' })
    expect([form.both(), form.presses()]).toEqual([[], 'write'])
  })

  it('an own save comes back, also in the server\'s way of writing it: no news, and the form shows it so', () => {
    const form = page()
    form.types({ ...READ, code: 'beta', name: 'Beta ' })
    expect(form.presses()).toBe('write')
    form.answers(true) // the answer is faster than the page
    form.reads({ ...READ, code: 'BETA', name: 'Beta' })
    expect([form.draft().code, form.draft().name, form.both()]).toEqual(['BETA', 'Beta', []])
    form.types({ ...form.draft(), name: 'Gamma ' })
    form.presses()
    form.reads({ ...READ, code: 'BETA', name: 'Gamma' }) // the page is faster than the answer
    form.answers(true)
    expect([form.draft().name, form.both()]).toEqual(['Gamma', []])
  })

  it('typed on while the own save is on its way: that stays, and it is no change of somebody else', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.presses()
    form.types({ ...READ, name: 'Alfa srl uni' })
    form.reads({ ...READ, name: 'Alfa srl' })
    form.answers(true)
    expect([form.draft().name, form.both(), form.presses()]).toEqual(['Alfa srl uni', [], 'write'])
  })

  it('typed on in the same field, and the answer is faster than the page: still their own', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.presses()
    form.types({ ...READ, name: 'Alfa srl uni' })
    form.answers(true)
    form.reads({ ...READ, name: 'Alfa srl' })
    expect([form.draft().name, form.presses()]).toEqual(['Alfa srl uni', 'write'])
  })

  it('a page that builds what the server says anew at every drawing: the old words never come back while the save is on its way home', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.presses()
    form.reads({ ...READ })
    form.answers(true)
    form.reads({ ...READ })
    expect(form.draft().name).toBe('Alfa srl')
    form.reads({ ...READ, name: 'Alfa srl' })
    expect([form.draft().name, form.both()]).toEqual(['Alfa srl', []])
  })

  it('a list by name: a name one adds and one that is taken away stay so when it is read again; the others follow', () => {
    const words = formHand<Record<string, string>>({ it: 'uno', en: 'one', fr: 'un' })
    words.types({ it: 'uno', en: 'one two', de: 'eins' })
    words.reads({ it: 'uno due', en: 'one', fr: 'un', es: 'uno' })
    expect(words.draft()).toEqual({ it: 'uno due', en: 'one two', de: 'eins', es: 'uno' })
    expect(words.both()).toEqual([])
    words.reads({ it: 'uno due', en: 'one', fr: 'un deux', es: 'uno' }) // somebody still writes in the one taken away
    expect([words.both(), words.presses()]).toEqual([['fr'], 'told'])
    words.takesTheirs()
    expect(words.draft()).toEqual({ it: 'uno due', en: 'one two', de: 'eins', es: 'uno', fr: 'un deux' })
  })

  it('refused because somebody was faster: it stays typed, and the next Save says what stands there', () => {
    for (const first of ['read', 'answer']) {
      const form = page()
      form.types({ ...READ, name: 'Alfa srl' })
      form.presses()
      if (first === 'read') form.reads({ ...READ, name: 'Alfa spa' })
      form.answers(false)
      if (first === 'answer') form.reads({ ...READ, name: 'Alfa spa' })
      expect([form.draft().name, form.presses(), form.presses()]).toEqual(['Alfa srl', 'told', 'write'])
    }
  })

  it('rows that are saved one by one: the Save of one asks only about its own fields, and the other\'s clash is asked at the other\'s Save', () => {
    const table = formHand<Record<string, string>>({ 'a|n': '1', 'b|n': '1' })
    table.types({ 'a|n': '2', 'b|n': '2' })
    table.reads({ 'a|n': '1', 'b|n': '9' })
    expect(table.presses((field) => field.startsWith('a|'))).toBe('write')
    expect(table.presses((field) => field.startsWith('b|'))).toBe('told')
  })

  it('a page that holds its draft itself: after a refused save the typed field stays, and the others never go back to what they said', () => {
    expect(rebased(READ, { ...READ, name: 'Alfa srl' }, { ...READ, city: 'Lucca', name: 'Alfa spa' })).toEqual({ ...READ, name: 'Alfa srl', city: 'Lucca' })
    expect(rebased(READ, READ, { ...READ, city: 'Lucca' })).toEqual({ ...READ, city: 'Lucca' })
  })

  it('saved, and typed back to what it said before: that stands and is written next, whichever comes first, the answer or the read', () => {
    for (const first of ['answer', 'read'] as const) {
      const form = page()
      form.types({ ...READ, name: 'Alfa srl' })
      expect(form.presses()).toBe('write')
      form.types({ ...form.draft(), name: READ.name })
      if (first === 'answer') form.answers(true)
      form.reads({ ...READ, name: 'Alfa srl' })
      if (first === 'read') form.answers(true)
      expect([first, form.draft().name, form.both(), form.presses()]).toEqual([first, READ.name, [], 'write'])
      form.answers(true)
      form.reads(READ)
      expect(form.draft()).toEqual(READ)
    }
  })

  it('a field nobody typed in still follows the others while the own save is on its way', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.presses()
    form.reads({ ...READ, name: 'Alfa srl', city: 'Lucca' })
    form.answers(true)
    form.reads({ ...READ, name: 'Alfa srl' })
    expect(form.draft()).toEqual({ ...READ, name: 'Alfa srl' })
  })

  it('typed there and back while somebody else changed it: theirs stands at Save, and never comes under the typing hand', () => {
    const form = page()
    form.types({ ...READ, name: 'Alfa srl' })
    form.reads({ ...READ, name: 'Alfa spa' })
    form.types({ ...form.draft(), name: READ.name })
    expect(form.draft().name).toBe(READ.name)
    form.types({ ...form.draft(), city: 'Lucca' })
    expect([form.presses(), form.draft()]).toEqual(['write', { ...READ, name: 'Alfa spa', city: 'Lucca' }])
  })

  it('many rounds by chance: alone, the form always ends with what one typed last; with somebody else, nothing of theirs is written over unasked', () => {
    let seed = 7
    const dice = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    interface Two { readonly a: string; readonly b: string }
    const wrong: string[] = []
    for (let round = 0; round < 4000; round++) {
      const others = round % 2 === 1
      let server: Two = { a: 'x', b: 'x' }
      const form = formHand<Two>(server)
      const meant: { a: string; b: string } = { ...server }
      const story: string[] = []
      /** What stands on the server by somebody else, and the person was not asked about. */
      const theirs = new Map<keyof Two, string>()
      let way: { arrives: boolean; answer: boolean; draft: Two } | null = null
      const arrive = () => {
        if (!way || way.arrives) return
        for (const field of ['a', 'b'] as const) if (theirs.has(field) && way.draft[field] !== theirs.get(field)) wrong.push(`${round}: over ${field}: ${story.join(' ')}`)
        server = way.draft
        theirs.clear()
        way.arrives = true
      }
      const read = () => {
        form.reads({ ...server })
        story.push(`read ${server.a}${server.b}`)
      }
      const answer = () => {
        if (!way) return
        arrive()
        form.answers(true)
        story.push('yes')
        way = null
      }
      const press = () => {
        if (way) return
        const said = form.presses()
        story.push(said)
        if (said === 'told') return theirs.clear()
        way = { arrives: false, answer: true, draft: form.draft() }
      }
      for (let step = 0; step < 12; step++) {
        const what = dice(others ? 6 : 5)
        const field = dice(2) === 0 ? 'a' : 'b'
        if (what <= 1) {
          const word = 'xyz'[dice(3)]!
          form.types({ ...form.draft(), [field]: word })
          meant[field] = word
          story.push(`${field}=${word}`)
        } else if (what === 2) press()
        else if (what === 3) {
          arrive()
          if (!others || way === null) read()
        } else if (what === 4) answer()
        else if (way === null) {
          server = { ...server, [field]: 'W' }
          theirs.set(field, 'W')
          story.push(`they ${field}=W`)
          read()
        }
      }
      if (others) continue
      answer()
      read()
      press()
      answer()
      read()
      if (form.draft().a !== meant.a || form.draft().b !== meant.b || server.a !== meant.a || server.b !== meant.b) wrong.push(`${round}: ${meant.a}${meant.b}, shows ${form.draft().a}${form.draft().b}: ${story.join(' ')}`)
    }
    expect(wrong.slice(0, 5)).toEqual([])
  })

  it('discarded: all as the server says it now', () => {
    const form = page()
    form.types({ ...READ, name: 'x' })
    form.reads({ ...READ, name: 'Alfa spa' })
    form.discards()
    expect([form.draft().name, form.both()]).toEqual(['Alfa spa', []])
  })
})

describe('answers that belong together', () => {
  interface Limit { readonly mode: 'OWN' | 'FOLLOW'; readonly amount: number | '' }
  const limit = (mode: Limit['mode'], amount: Limit['amount']): Limit => ({ mode, amount })

  it('"own" and how much are one answer: my 150 never stands under somebody else\'s "as every company"', () => {
    const mine = rebased(limit('OWN', 100), limit('OWN', 150), limit('FOLLOW', ''), oneAnswer<Limit>())
    expect(mine).toEqual(limit('OWN', 150))
    expect(bothChanged(limit('OWN', 100), mine, limit('FOLLOW', ''), oneAnswer<Limit>())).toEqual(['all'])
    expect(rebased(limit('OWN', 100), limit('OWN', 100), limit('FOLLOW', ''), oneAnswer<Limit>())).toEqual(limit('FOLLOW', ''))
  })

  it('only what both changed to something else is named', () => {
    const [then, mine, now] = [{ over: 5, under: 5, how: 'WARN' }, { over: 8, under: 5, how: 'STOP' }, { over: 6, under: 4, how: 'STOP' }]
    expect(rebased(then, mine, now)).toEqual({ over: 8, under: 4, how: 'STOP' })
    expect(bothChanged(then, rebased(then, mine, now), now)).toEqual(['over'])
    expect(bothChanged(now, { ...now, over: 9 }, now)).toEqual([])
  })
})
