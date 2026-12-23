import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * An office role comes to a person through ONE function (assignments.ts giveRoles), which asks whether money would show further than it was given
 * (money-reach.ts). A new place that writes an assignment by itself would forget to ask: it is named here, with why it needs not.
 */
const SRC = fileURLToPath(new URL('../../../', import.meta.url))
const WRITES: Readonly<Record<string, string>> = {
  'platform/auth/roles/assignments.ts': 'giveRoles',
  'platform/admin/first-company/first-company.ts': 'the first Owner: everything, everywhere, and nothing beside it',
  'platform/auth/partners/people.ts': 'the people of a customer or a supplier: their session is their own party’s only',
  'platform/auth/portal/accept.ts': 'the same, when they accept',
}

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'testing' || entry.name === 'generated' ? [] : files(path)
    return entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [path] : []
  })

describe('the ways an office role comes to a person', () => {
  it('are these, and each new one goes through giveRoles', () => {
    const writing = files(SRC).filter((path) => /roleAssignment\s*\.\s*(create|createMany|createManyAndReturn|upsert)\(|INSERT INTO "RoleAssignment"/.test(readFileSync(path, 'utf8')))
    expect(writing.map((path) => relative(SRC, path)).sort()).toEqual(Object.keys(WRITES).sort())
  })
})
