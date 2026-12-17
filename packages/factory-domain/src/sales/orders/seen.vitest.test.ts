import { describe, expect, it } from 'vitest'
import { NO_NEWS, rowNewsOf, seenAtOf, unreadSinceOf, type SeenMark } from './seen'

const at = (hour: number, minute = 0): Date => new Date(Date.UTC(2026, 11, 17, hour, minute))
const since = at(6)
const seen = (hour: number, markedUnread: Date | null = null): SeenMark => ({ seenAt: at(hour), markedUnreadAt: markedUnread })

describe('N15: the bold row', () => {
  it('a record never opened is read up to the start: the later of the marks’ first day and the account’s', () => {
    expect(unreadSinceOf(at(6), at(3))).toEqual(at(6))
    expect(unreadSinceOf(at(6), at(9))).toEqual(at(9))
    expect(unreadSinceOf(null, at(9))).toEqual(at(9))
    expect(rowNewsOf([], since, { orderAt: at(5), filesAt: [at(4)], messageAt: at(5, 59) })).toEqual({ unread: false, newOrder: false, newFiles: 0 })
    expect(rowNewsOf([], since, { orderAt: at(7), filesAt: [], messageAt: null })).toEqual({ unread: true, newOrder: true, newFiles: 0 })
  })

  it('news of the other side after the last opening makes it bold; opening it again ends it', () => {
    const news = { orderAt: at(7), filesAt: [at(7), at(9), at(10)], messageAt: at(11) }
    expect(rowNewsOf([seen(8)], since, news)).toEqual({ unread: true, newOrder: false, newFiles: 2 })
    expect(rowNewsOf([seen(10)], since, news)).toEqual({ unread: true, newOrder: false, newFiles: 0 })
    expect(rowNewsOf([seen(12)], since, news)).toEqual({ unread: false, newOrder: false, newFiles: 0 })
    expect(rowNewsOf([seen(8)], since, NO_NEWS).unread).toBe(false)
  })

  it('"Mark as not read" makes it bold with nothing new; a later opening ends it', () => {
    expect(rowNewsOf([seen(8, at(9))], since, NO_NEWS)).toEqual({ unread: true, newOrder: false, newFiles: 0 })
    // Opening clears the column; a mark older than an opening of the other record of the same order counts no more.
    expect(rowNewsOf([seen(8, at(9)), seen(10)], since, NO_NEWS).unread).toBe(false)
    expect(rowNewsOf([seen(8), seen(7, at(9))], since, NO_NEWS).unread).toBe(true)
  })

  it('a confirmed order keeps what was read on the Sent order it came from', () => {
    expect(seenAtOf([seen(8), seen(10)], since)).toEqual(at(10))
    expect(rowNewsOf([seen(10)], since, { orderAt: at(9), filesAt: [at(9)], messageAt: null }).unread).toBe(false)
  })
})
