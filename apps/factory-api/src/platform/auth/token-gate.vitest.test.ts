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
const fill = (gate: TokenGate, kind: 'session' | 'device', address: string, count: number, name = address): number =>
  Array.from({ length: count }, (_, i) => gate.look(kind, address, `${kind}-${name}-${i}`)).filter((wait) => wait > 0).length

describe('the gate for tokens from before the proof', () => {
  it('lets each address look for a number of different ones a minute, then says how long to wait; the next minute is new', () => {
    const { gate, time } = gateAt()
    expect(fill(gate, 'session', '192.0.2.1', TOKEN_GATE.perAddress)).toBe(0)
    time.now += 20_000
    expect(gate.look('session', '192.0.2.1', 'one-more')).toBe(TOKEN_GATE.windowMs - 20_000)
    expect(gate.look('session', '192.0.2.2', 'one-more')).toBe(0)
    time.now += TOKEN_GATE.windowMs - 20_000
    expect(gate.look('session', '192.0.2.1', 'one-more-again')).toBe(0)
  })

  it('counts a token once: a page that asks many times with the same one is not many', () => {
    const { gate } = gateAt()
    for (let i = 0; i < 10 * TOKEN_GATE.perAddress; i++) expect(gate.look('session', '192.0.2.1', 'the-same')).toBe(0)
    expect(fill(gate, 'session', '192.0.2.1', TOKEN_GATE.perAddress - 1)).toBe(0)
  })

  it('has one number for everybody together, and devices are not among them: a tablet goes on whatever happens elsewhere', () => {
    const { gate } = gateAt()
    let refused = 0
    for (let i = 0; i < TOKEN_GATE.all / 10; i++) refused += fill(gate, 'session', `198.51.100.${i}`, 10)
    expect(refused).toBe(0)
    expect(gate.look('session', '203.0.113.5', 'somebody')).toBeGreaterThan(0)
    expect(gate.look('device', '203.0.113.5', 'a-tablet')).toBe(0)
    for (let i = 0; i < 100; i++) expect(fill(gate, 'device', `198.51.100.${i}`, 20)).toBe(0)
    expect(gate.look('device', '203.0.113.5', 'another-tablet')).toBe(0)
    expect(fill(gate, 'device', '203.0.113.5', TOKEN_GATE.devicesPerAddress - 2)).toBe(0)
    expect(gate.look('device', '203.0.113.5', 'one-too-many')).toBeGreaterThan(0)
  })

  it('a token that was right once needs no look any more, and the memory of them has an end', () => {
    const { gate } = gateAt()
    gate.remember('right')
    fill(gate, 'session', '192.0.2.1', TOKEN_GATE.perAddress)
    expect(gate.look('session', '192.0.2.1', 'right')).toBe(0)
    for (let i = 0; i < TOKEN_GATE.remembered; i++) gate.remember(`other-${i}`)
    expect(gate.look('session', '192.0.2.1', 'right')).toBeGreaterThan(0)
    expect(gate.look('session', '192.0.2.1', `other-${TOKEN_GATE.remembered - 1}`)).toBe(0)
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
    const reads = /\bparse(?:Portal|Link|Site)?Token\(/g
    const problems: string[] = []
    let admitted = 0
    for (const file of files(SRC)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          // The functions themselves, comments, and the keys of the routes' own limits (they open nothing).
          if (/export (?:function|const) parse/.test(line) || /^\s*(?:\*|\/\/)/.test(line) || /keyGenerator: /.test(line)) return
          for (const match of line.matchAll(reads)) {
            if (/admitted\(request, $/.test(line.slice(0, match.index))) admitted++
            else problems.push(`${relative(SRC, file)}:${index + 1}: ${line.trim().slice(0, 140)}`)
          }
        })
    }
    expect(problems, 'wrap it: admitted(request, parse…Token(…)), platform/auth/token-gate.ts').toEqual([])
    expect(admitted).toBeGreaterThan(20)
  })
})
