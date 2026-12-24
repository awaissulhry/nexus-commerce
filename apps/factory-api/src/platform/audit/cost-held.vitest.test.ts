import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { COST_HELD_ACTION_PREFIXES, COST_HELD_ACTIONS, COST_HELD_RECORDS, seesCostChanges } from './cost-held'

/**
 * owr-b-81: the premises of the cost wall in the audit read (cost-held.ts), pinned on the source — a listed record or action that no
 * writer uses is a dead entry; a costing command NOT named `costing.…` would slip past the prefix rule; a `costing.…` command outside the
 * costing area would be held by it unseen.
 */

const SRC = fileURLToPath(new URL('../..', import.meta.url))
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return name.endsWith('.ts') && !name.includes('.test.') ? [path] : []
  })
}
const ALL = sources(SRC).map((path) => ({ path: path.slice(SRC.length), text: readFileSync(path, 'utf8') }))
const COMMAND_NAME = /\bname: '([a-zA-Z]+\.[a-zA-Z.]+)'/g
const namesIn = (text: string) => [...text.matchAll(COMMAND_NAME)].map((match) => match[1]!)

/** The body of `function name(…) { … }` in a source (between its braces), for the pins below. */
function bodyOf(source: string, name: string): string {
  const start = source.search(new RegExp(`function ${name}\\(`))
  if (start < 0) throw new Error(`no function ${name}`)
  let at = source.indexOf('(', start)
  for (let depth = 0; at < source.length; at++) {
    if (source[at] === '(') depth++
    else if (source[at] === ')' && --depth === 0) break
  }
  const open = source.indexOf('{', at)
  for (let depth = 0, end = open; end < source.length; end++) {
    if (source[end] === '{') depth++
    else if (source[end] === '}' && --depth === 0) return source.slice(open + 1, end)
  }
  throw new Error(`function ${name} has no end`)
}

const actor = (permissions: string[]): Actor => ({ tenantId: 't', actorId: 'u', audience: 'office', grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' }] }) as unknown as Actor

describe('owr-b-81 cost-held: the rule and its premises', () => {
  it('seesCostChanges is the cost grain, and only it', () => {
    expect(seesCostChanges(actor(['audit.read']))).toBe(false)
    expect(seesCostChanges(actor(['audit.read', grainPermission('price')]))).toBe(false)
    expect(seesCostChanges(actor(['audit.read', grainPermission('cost')]))).toBe(true)
  })

  it('every held record type is written to the audit log by some command', () => {
    for (const type of COST_HELD_RECORDS) {
      const writer = ALL.find((file) => file.text.includes(`recordType: '${type}'`) || file.text.includes(`type: '${type}', id`))
      expect(writer, type).toBeDefined()
    }
  })

  it('every held action is a real command', () => {
    const names = new Set(ALL.flatMap((file) => namesIn(file.text)))
    for (const action of COST_HELD_ACTIONS) expect(names.has(action), action).toBe(true)
  })

  it("the prefix rule's premise: every costing command is named costing.…, and no other command is", () => {
    expect(COST_HELD_ACTION_PREFIXES).toEqual(['costing.'])
    for (const file of ALL) {
      const names = namesIn(file.text)
      if (file.path.startsWith('modules/costing/')) expect(names.filter((name) => !name.startsWith('costing.')), file.path).toEqual([])
      else expect(names.filter((name) => name.startsWith('costing.')), file.path).toEqual([])
    }
  })

  // FR-EC-2 (second end check 8c008739b4): FR-1m/FR-1n reshaped the scopes (rowsSeen, the per-company history), so the pin no longer
  // counts one spelling; it reads every return of both scopes instead — each one goes through moneyHeld, and nothing else calls the walls.
  it("read.ts: both audit scopes go through moneyHeld (the payments, the price AND the cost wall)", () => {
    const read = readFileSync(join(SRC, 'platform/audit/read.ts'), 'utf8')
    expect(read).not.toMatch(/return priceHeld\(|= priceHeld\(|return costHeld\(actor, scope|= costHeld\(/)
    expect(bodyOf(read, 'moneyHeld').trim()).toBe('return costHeld(actor, priceHeld(actor, paymentsHeld(actor, scope, heard)))')
    for (const scope of ['auditScope', 'auditHistoryScope']) {
      const returns = [...bodyOf(read, scope).matchAll(/\breturn\b\s*([^\n]*)/g)].map((match) => match[1]!)
      expect(returns.length, scope).toBeGreaterThan(0)
      for (const value of returns) expect(value, scope).toMatch(/^moneyHeld\(actor, /)
    }
    // The walls are called nowhere else: priceHeld and costHeld only inside moneyHeld (besides their own definitions).
    const rest = read.replace(bodyOf(read, 'moneyHeld'), '').replace(/function (priceHeld|costHeld)\(/g, '')
    expect(rest).not.toMatch(/\b(priceHeld|costHeld)\(/)
  })
})
