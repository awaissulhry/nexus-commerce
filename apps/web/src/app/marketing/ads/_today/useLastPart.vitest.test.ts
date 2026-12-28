/** Which part a page opens on. */
import { describe, expect, it } from 'vitest'
import { lastPart } from './useLastPart'

describe('the part where a person was last time', () => {
  const parts = ['ours', 'audiences']
  it('opens with the bare address of the page; the places of the bar "Where" ask for nothing', () => {
    expect([lastPart('', 'audiences', parts), lastPart('?chs=amazon&mks=IT', 'audiences', parts), lastPart('?at=ebay-IT', 'ours', parts)]).toEqual(['audiences', 'audiences', 'ours'])
  })
  it('a link that asks for something opens exactly that; nothing kept, or a part that is gone: the first one', () => {
    expect([lastPart('?week=2026-03-02', 'audiences', parts), lastPart('?tab=market', 'ours', parts), lastPart('', null, parts), lastPart('', 'gone', parts)]).toEqual([null, null, null, null])
  })
})
