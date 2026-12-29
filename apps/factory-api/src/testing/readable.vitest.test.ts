import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readableText } from './readable'

/**
 * cw-fx9 — `readableText`: the text a wall test searches for a figure. The first case is the end check's own flake: the alert row
 * of B-CP-021 held no amount, and its "no amount" check failed on the Owner's generated user id. Every id here is made up.
 */
describe('readableText: what a person reads of rows — generated ids and times left out, everything else kept', () => {
  // The notification row of the failed run, as the test read it: no amount anywhere; "399" stands in the user id by chance.
  const row = {
    userId: '01a2075d-7197-77c2-82a6-88e2939977b7',
    category: 'ALERT',
    messageKey: 'notifications.priceCheck.customerChanged',
    params: { orderId: '01a2075d-89bd-752c-907e-1828944cf46e' },
    recordType: 'SalesOrder',
    recordId: '01a2075d-89bd-752c-907e-1828944cf46e',
    recordLabel: 'SO-2026-0003',
  }

  it('a figure that stands in a generated id by chance is no figure a person reads', () => {
    expect(JSON.stringify([row])).toMatch(/399|420/) // the flake: "…88e2939977b7"
    expect(readableText([row])).not.toMatch(/399|420/)
    expect(readableText([row])).toBe('[{"userId":"<id>","category":"ALERT","messageKey":"notifications.priceCheck.customerChanged","params":{"orderId":"<id>"},"recordType":"SalesOrder","recordId":"<id>","recordLabel":"SO-2026-0003"}]')
  })

  it('the wall keeps its strength: an amount in a word, a label, a parameter or a number still shows', () => {
    expect(readableText([{ ...row, recordLabel: 'SO-2026-0003 · 399,00' }])).toMatch(/399|420/)
    expect(readableText([{ ...row, params: { orderId: row.params.orderId, figure: '420' } }])).toMatch(/399|420/)
    expect(readableText([{ ...row, params: { orderId: row.params.orderId, unitPrice: 399 } }])).toMatch(/399|420/)
    expect(readableText([{ ...row, messageKey: 'notifications.priceCheck.customerChanged.420' }])).toMatch(/399|420/)
    // Also beside an id in one string, and as a key.
    expect(readableText({ groupKey: `price:${row.recordId}:399` })).toBe('{"groupKey":"price:<id>:399"}')
    expect(readableText({ [row.recordId]: { 420: true } })).toBe('{"<id>":{"420":true}}')
  })

  it('a time is left out (its seconds and milliseconds are digits of their own); a plain day stays', () => {
    const at = new Date('2026-11-23T07:45:00.399Z')
    expect(JSON.stringify({ at })).toMatch(/399/)
    expect(readableText({ at, since: '2026-11-23T18:50:04.200+01:00', due: '2026-12-04' })).toBe('{"at":"<time>","since":"<time>","due":"2026-12-04"}')
    expect(readableText({ note: 'Due 2026-12-04, 18.50 a piece' })).toMatch(/18\.50/)
  })

  it('nothing to read: an empty text, never a throw', () => {
    expect(readableText(undefined)).toBe('')
    expect(readableText(null)).toBe('null')
    expect(readableText([])).toBe('[]')
  })
})

describe('no test looks for a short figure in a text with generated ids', () => {
  const SRC = fileURLToPath(new URL('..', import.meta.url))
  // Of a random id one in 256 pairs of signs is "50", and one id has thirty pairs: with two to five digits such a test is red by chance ("4321" in an answer
  // of eighteen rows: once in 140 runs). Also where the figure stands beside words or other forms of it (`/480|48[.,]?000|four hundred/`, red for an id that
  // ended "-4809c100d9aa"), in a list of words that are looked for one by one, and in an answer that got a name first.
  const FIGURE = String.raw`\.not\.to(?:Contain\((['"\`])\d{2,5}\2\)|Match\(\/(?:[^/]*\|)?\d{2,5}(?:\|[^/]*)?\/[a-z]*\))`
  const RAW = String.raw`(JSON\.stringify\(.+\)|[\w.]+\.(?:body|text|said)|\w+)`
  const ONE = new RegExp(String.raw`expect\(${RAW}(?:, [^)]+)?\)${FIGURE}`)
  const EACH = /for \(const (\w+) of \[(.*?)\](?: as const)?\).*?expect\((.+?)(?:, .+?)?\)\.not\.toContain\(\1\)/
  const FIGURE_IN_LIST = /(?:^|[\s,])(['"`])\d{2,5}\1(?=\s*(?:,|$))/
  /**
   * The lines of a test that look for a short figure in a text with generated ids. A list that looks for an id too, on purpose (a private file that must not
   * be named), keeps the raw answer for it and asks for the figure in a line of its own: without its ids no answer names a file.
   */
  const byChance = (source: string): number[] => {
    const lines = source.split('\n')
    // A name stands for what it was made of last, above that line: `const text = readableText(answer)`.
    const readable = (name: string, until: number) => /= (?:await )?readableText\(/.test(lines.slice(0, until + 1).findLast((line) => new RegExp(String.raw`(?:const|let) ${name} = `).test(line)) ?? '')
    const raw = (what: string, at: number) => !/^readableText\(/.test(what) && !(/^\w+$/.test(what) && readable(what, at))
    return lines.flatMap((line, index) => {
      const each = EACH.exec(line)
      const hit = each ? FIGURE_IN_LIST.test(each[2]!) && raw(each[3]!, index) : raw(ONE.exec(line)?.[1] ?? 'readableText(', index)
      return hit ? [index + 1] : []
    })
  }
  const tests = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? tests(join(dir, entry.name)) : entry.name.endsWith('.test.ts') ? [join(dir, entry.name)] : []))

  it('each asks readableText instead', () => {
    const chance = (line: string, before = '') => byChance(`${before}\n${line}`).length > 0
    for (const line of [
      "expect(JSON.stringify(lines)).not.toContain('50')",
      "expect(answer.body).not.toContain('12300')",
      'expect(JSON.stringify(refused.body) + JSON.stringify(cards)).not.toMatch(/480|48[.,]?000|four hundred/)',
      'expect(JSON.stringify(row)).not.toMatch(/"amount"|569/i)',
      "for (const amount of ['4321', '4000']) expect(without.body).not.toContain(amount)",
      "for (const word of ['WALLPRICE', '4321']) expect(before.said, word).not.toContain(word)",
      "expect(text, role.key).not.toContain('50000')",
    ])
      expect(chance(line), line).toBe(true)
    for (const line of [
      "expect(readableText(lines)).not.toContain('50')",
      'expect(JSON.stringify(row)).not.toMatch(/10[.,]50|SEED-SO-0001/)',
      "for (const amount of ['4321', '4000']) expect(readableText(without.body)).not.toContain(amount)",
      // In its quotes a figure is a value of its own, never a part of an id.
      `for (const marker of [party, '"420"']) expect(body, marker).not.toContain(marker)`,
      "for (const amount of ['481.25', '4812500']) expect(body).not.toContain(amount)",
    ])
      expect(chance(line), line).toBe(false)
    expect(chance("expect(text).not.toContain('50000')", 'const text = readableText(answer.body)')).toBe(false)
    expect(chance("expect(text).not.toContain('50000')", 'const text = readableText(answer.body)\nconst text = JSON.stringify(other.body)')).toBe(true)
    const found = tests(SRC).filter((file) => !file.endsWith('readable.vitest.test.ts')).flatMap((file) => byChance(readFileSync(file, 'utf8')).map((line) => `${relative(SRC, file)}:${line}`))
    expect(found).toEqual([])
  })
})
