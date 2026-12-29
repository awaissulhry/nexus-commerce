import { describe, expect, it } from 'vitest'
import type { WayView } from '@nexus/shared/messages'
import { buyersOf, markOf, pressedWords, summaryOfWays, wayState } from './waysModel'

const way = (over: Partial<WayView> = {}): WayView => ({ way: 'EBAY', name: 'eBay', isOn: false, by: null, at: null, person: null, words: '', held: null, fix: null, ...over })

describe('"Answers from Nexus go out": the words of a line', () => {
  it('🔴 a channel nobody touched is Off; On says since when and by whom; On that is stopped does not say "on"', () => {
    expect(wayState(way())).toEqual({ words: 'Off', tone: 'off' })
    expect(wayState(way({ isOn: true, by: 'PERSON', at: '2026-12-29T12:00:00Z', person: 'Test person' }))).toEqual({ words: 'On since 29 Dec 2026, by Test person', tone: 'on' })
    expect(wayState(way({ isOn: true, by: 'SERVER' }))).toEqual({ words: 'On, set on the server', tone: 'on' })
    expect(wayState(way({ by: 'PERSON', at: '2026-12-29T12:00:00Z' }))).toEqual({ words: 'Off since 29 Dec 2026', tone: 'off' })
    expect(wayState(way({ isOn: true, held: 'No mail can leave yet.' }))).toEqual({ words: 'On, but nothing goes out', tone: 'stopped' })
  })
  it('the head counts only what really goes out', () => {
    expect(summaryOfWays([way(), way({ way: 'EMAIL' })])).toBe('All off. No answer goes to a buyer.')
    expect(summaryOfWays([way({ isOn: true }), way({ way: 'EMAIL', isOn: true, held: 'x' })])).toBe('1 of 2 on')
  })
  it('what is said after the press, with what came back', () => {
    expect(pressedWords(way({ isOn: true }), 0)).toBe('eBay is on. What you send in a chat now goes to the buyer.')
    expect(pressedWords(way({ isOn: true }), 1)).toContain('1 message that had not left is a draft again.')
    expect(pressedWords(way({ way: 'EMAIL' }), 2)).toBe('Your own shop is off. Nothing goes to buyers of your own shop any more. 2 messages that had not left are drafts again.')
    expect([buyersOf(way()), markOf('EMAIL'), markOf('MESSENGER')]).toEqual(['eBay buyers', 'SHOPIFY', 'MESSENGER'])
  })
})
