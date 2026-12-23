import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { USED_REQUEST } from '../../product/styles/used'
import { DRAFT_REQUEST, LISTED_REQUEST } from './listed'

it('the rule of the listed requests imports nothing: it stands before anything that reads it while the modules load', () => {
  expect(readFileSync(new URL('./listed.ts', import.meta.url), 'utf8')).not.toMatch(/^import /m)
  expect(USED_REQUEST).toEqual({ status: { in: [DRAFT_REQUEST.status, LISTED_REQUEST.status] } })
})
