/** The weeks of the change log took over the weekly digest of eBay: a total never adds pounds and euros. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('no total is written as if all of it were euros', () => {
  expect(readFileSync(join(__dirname, 'Weeks.tsx'), 'utf8')).not.toContain('eurC(')
})
it('the clicks of a shop never stand in the line of one of its currencies, with the next line left blank', () => {
  const src = readFileSync(join(__dirname, 'Weeks.tsx'), 'utf8')
  expect(src).not.toMatch(/i \? '' : count/)
  expect(src.match(/count\(c\.numbers\.clicks\)/g)).toHaveLength(1)
})
