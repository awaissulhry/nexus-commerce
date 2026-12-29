/** Nobody deletes a product past the bin: the web route that did it is gone, and "Not finished" uses the bin, with a way back. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('🔴 no page has a way past the bin', () => {
  const app = join(__dirname, '../../app')
  expect(existsSync(join(app, 'api/catalog/products/[id]/route.ts'))).toBe(false)
  const unfinished = readFileSync(join(app, 'products/_unfinished/UnfinishedClient.tsx'), 'utf8')
  expect(unfinished).toContain("sendBulk('bulk-soft-delete'"); expect(unfinished).toContain("sendBulk('bulk-restore'")
})
