import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { jobEffect, jobName, JOBS_WITH_EFFECT } from './jobWords'

it('names a job in words, and says what a press can do to money, buyers or data', () => {
  expect([jobName('refund-retry'), jobName('ebay-orders-sync'), jobName('fba-status-poll')]).toEqual(['Refund retry', 'eBay orders sync', 'FBA status poll'])
  expect(jobEffect('refund-retry')).toMatch(/Money can go back to buyers/)
  expect([jobEffect('ebay-orders-sync'), jobEffect('forecast'), jobEffect('')]).toEqual([null, null, null])
})
it('every job that asks first is a job of the server', () => {
  const registry = readFileSync(join(__dirname, '../../../../../api/src/jobs/cron-registry.ts'), 'utf8')
  for (const name of JOBS_WITH_EFFECT) expect({ name, there: new RegExp(`^  '?${name}'?:`, 'm').test(registry) }).toEqual({ name, there: true })
})
