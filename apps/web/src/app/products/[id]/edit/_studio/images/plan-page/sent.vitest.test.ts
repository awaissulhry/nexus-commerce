import { describe, expect, it } from 'vitest'
import type { LineStatus, PublishLine, PublishRun } from './imagesApi'
import { runWords, sentPlaces } from './sent'

const line = (key: string, status: LineStatus, channel: PublishLine['channel'] = 'AMAZON'): PublishLine => ({ id: `${key}-${status}`, place: key, key, channel, market: '', sku: 'A-1', status, message: null, attempts: 1, sentAt: null, checkedAt: null, canRetry: status === 'FAILED' })
const run = (status: PublishRun['status'], ...lines: PublishLine[]): PublishRun => ({ id: 'r', status, startedAt: '', finishedAt: null, total: lines.length, counts: {} as PublishRun['counts'], lines })

describe('a send in words', () => {
  it('counts while it goes on, and says what failed and what is only sent', () => {
    expect(sentPlaces(run('WORKING', line('Amazon', 'SENT'), line('Amazon', 'WAITING'), line('eBay', 'WAITING', 'EBAY'))).map(p => p.words)).toEqual(['Sending 1 of 2', 'Sending 0 of 1'])
    expect(sentPlaces(run('DONE', line('Amazon', 'FAILED'), line('Amazon', 'SENT'), line('eBay', 'LIVE', 'EBAY'))).map(p => [p.tone, p.words])).toEqual([['danger', '1 of 2 SKUs failed, 1 of 2 SKUs sent, not seen on sale yet'], ['success', 'Live']])
  })
  it('says "Live" only when Nexus saw the photos there', () => expect(sentPlaces(run('DONE', line('eBay', 'SENT', 'EBAY')))[0].words).toBe('Sent, not seen on sale yet'))
  it('the end: how much did not arrive', () => {
    expect(runWords(run('DONE', line('Amazon', 'FAILED'), line('Amazon', 'SENT'))).text).toMatch(/^1 SKU did not reach Amazon/)
    expect(runWords(run('DONE', line('eBay', 'FAILED', 'EBAY'))).text).toMatch(/^The photos did not reach eBay/)
    expect(runWords(run('DONE', line('eBay', 'SENT', 'EBAY'))).tone).toBe('success')
  })
})
