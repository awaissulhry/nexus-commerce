import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { TOKEN_GATE, TokenGate } from './token-gate'

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const gateAt = () => {
  const time = { now: 1_000_000 }
  return { gate: new TokenGate(() => time.now), time }
}
const fill = (gate: TokenGate, address: string, count: number, name = address): number =>
  Array.from({ length: count }, (_, i) => gate.look(address, `${name}-${i}`)).filter((wait) => wait > 0).length

describe('the gate for tokens from before the proof', () => {
  it('lets each network look for a number of different ones a minute, then says how long to wait; the next minute is new', () => {
    const { gate, time } = gateAt()
    expect(fill(gate, '192.0.2.1', TOKEN_GATE.perNetwork)).toBe(0)
    time.now += 20_000
    expect(gate.look('192.0.2.1', 'one-more')).toBe(TOKEN_GATE.windowMs - 20_000)
    expect(gate.look('192.0.2.2', 'one-more')).toBe(0)
    time.now += TOKEN_GATE.windowMs - 20_000
    expect(gate.look('192.0.2.1', 'one-more-again')).toBe(0)
  })

  it('counts one IPv6 line as one network, whatever addresses it uses', () => {
    const { gate } = gateAt()
    let refused = 0
    for (let i = 0; i < TOKEN_GATE.all; i++) if (gate.look(`2001:db8:1:2::${i.toString(16)}`, `one-line-${i}`) > 0) refused++
    expect(refused).toBe(TOKEN_GATE.all - TOKEN_GATE.perNetwork)
    expect(fill(gate, '2001:db8:1:3::1', 10)).toBe(0)
  })

  it('counts a token once: a page that asks many times with the same one is not many', () => {
    const { gate } = gateAt()
    for (let i = 0; i < 10 * TOKEN_GATE.perNetwork; i++) expect(gate.look('192.0.2.1', 'the-same')).toBe(0)
    expect(fill(gate, '192.0.2.1', TOKEN_GATE.perNetwork - 1)).toBe(0)
  })

  it('has one number for everybody together; when it is used up, a quiet network still gets its few', () => {
    const { gate } = gateAt()
    let refused = 0
    for (let i = 0; i < TOKEN_GATE.all / 10; i++) refused += fill(gate, `198.51.100.${i}`, 10)
    expect(refused).toBe(0)
    expect(gate.look('198.51.100.1', 'more')).toBeGreaterThan(0)
    expect(fill(gate, '203.0.113.5', TOKEN_GATE.quiet)).toBe(0)
    expect(gate.look('203.0.113.5', 'one-too-many')).toBeGreaterThan(0)
  })

  it('a token that was right once needs no look any more, and the memory of them has an end', () => {
    const { gate } = gateAt()
    gate.remember('right')
    fill(gate, '192.0.2.1', TOKEN_GATE.perNetwork)
    expect(gate.look('192.0.2.1', 'right')).toBe(0)
    for (let i = 0; i < TOKEN_GATE.remembered; i++) gate.remember(`other-${i}`)
    expect(gate.look('192.0.2.1', 'right')).toBeGreaterThan(0)
    expect(gate.look('192.0.2.1', `other-${TOKEN_GATE.remembered - 1}`)).toBe(0)
  })
})

describe('no way around the gate', () => {
  it('every token the API reads from a request is admitted before anything is done with it', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return entry.name === 'testing' ? [] : files(path)
        return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
      })
    const problems: string[] = []
    let admitted = 0
    for (const file of files(SRC)) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/\bparse\w*Token\(/g)) {
        const start = text.lastIndexOf('\n', match.index) + 1
        const line = text.slice(start, text.indexOf('\n', match.index))
        // The functions themselves, comments, and the keys of the routes' own limits (they open nothing).
        // parseSessionToken: the floor session's secret names no scope; it is looked up in the scope of its device, which is admitted.
        if (match[0] === 'parseSessionToken(') continue
        if (/export (?:function|const) parse/.test(line) || /^\s*(?:\*|\/\/)/.test(line) || /keyGenerator: /.test(line)) continue
        if (/\badmitted\(\s*request,\s*$/.test(text.slice(0, match.index))) admitted++
        else problems.push(`${relative(SRC, file)}:${text.slice(0, match.index).split('\n').length}: ${line.trim().slice(0, 140)}`)
      }
    }
    expect(problems, 'wrap it: admitted(request, parse…Token(…)), platform/auth/token-gate.ts').toEqual([])
    expect(admitted).toBeGreaterThan(20)
  })
})
