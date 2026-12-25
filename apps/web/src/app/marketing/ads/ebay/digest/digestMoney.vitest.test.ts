/** The weekly digest of eBay: a total never adds pounds and euros. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('the digest never writes a total as if all of it were euros', () => {
  expect(readFileSync(join(__dirname, 'EbayDigestClient.tsx'), 'utf8')).not.toContain('eurC(')
})
