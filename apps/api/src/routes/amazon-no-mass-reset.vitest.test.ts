/**
 * Two old "emergency" routes took every product family of the business apart and deleted products for good, past the bin,
 * for anybody with the right to sync channels. No page and no tool called them. They are gone and stay gone (2026-12-24).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('no route resets all families or deletes parents in one press', () => {
  const folder = new URL('./', import.meta.url)
  const files = readdirSync(folder).filter((name) => name.endsWith('.ts') && !name.includes('.test.'))
  expect(files.length).toBeGreaterThan(100)
  const found = files.filter((name) => /clear-hierarchy|cleanup-bad-parents/.test(readFileSync(new URL(name, folder), 'utf8')))
  expect(found).toEqual([])
})
