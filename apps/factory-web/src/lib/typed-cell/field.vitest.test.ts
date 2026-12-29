import { describe, expect, it } from 'vitest'
import { fieldHand } from './field'

/** A field as a page draws it: the text a person sees and types, what the server says, and what was written. */
function page(says: string, half?: Parameters<typeof fieldHand>[1]) {
  let now = 0
  const hand = fieldHand(says, half, () => now)
  const field = { text: half?.text ?? says, server: says, taken: says, written: [] as string[], ends: [] as string[] }
  const follow = () => {
    if (hand.free() && field.taken !== field.server) field.text = field.taken = field.server
  }
  const end = (how: 'enter' | 'leave') => {
    const what = hand.ends(how, field.text.trim(), field.server)
    field.ends.push(what)
    if (what === 'write') field.written.push(field.text)
    if (what === 'same') field.text = field.taken = field.server
    follow()
  }
  return {
    field,
    hand,
    enters: () => hand.enters(field.server),
    keys: (text: string) => {
      for (const key of text) {
        hand.types(field.server)
        field.text = key === '<' ? '' : `${field.text}${key}`
      }
    },
    server: (value: string) => {
      field.server = value
      follow()
    },
    enter: () => end('enter'),
    leave: () => end('leave'),
    esc: () => {
      hand.letsGo(field.server)
      field.text = field.taken = field.server
    },
    refused: () => hand.refused(),
    wait: (ms: number) => void (now += ms),
  }
}

describe('a field that shows what the server says and saves itself', () => {
  it('refused: it stays typed; going through it asks nobody again, Enter does, and so does a new key', () => {
    const one = page('53')
    one.enters()
    one.keys('<5x')
    one.enter()
    one.refused()
    one.field.text = '5x'
    for (let time = 0; time < 3; time++) {
      one.enters()
      one.leave()
    }
    expect([one.field.written, one.field.text, one.hand.typed()]).toEqual([['5x'], '5x', true])
    one.enters()
    one.enter()
    expect(one.field.written).toEqual(['5x', '5x'])
    one.refused()
    one.field.text = '5x'
    one.enters()
    one.keys('<55')
    one.leave()
    expect(one.field.written).toEqual(['5x', '5x', '55'])
  })

  it('two people: a price that comes while one types never goes under the hand, and nothing is written over it unseen', () => {
    const one = page('500')
    one.enters()
    one.keys('<53')
    one.server('530')
    one.keys('1')
    expect(one.field.text).toBe('531')
    one.enter()
    expect([one.field.ends, one.field.written, one.field.text]).toEqual([['told'], [], '531'])
    // Told what it is now: Enter writes theirs over, and what stands in the field is what they typed.
    one.enter()
    expect([one.field.ends.at(-1), one.field.written]).toEqual(['write', ['531']])
  })

  it('one person alone: their own save that comes back late is no change of somebody else, and not put under the hand', () => {
    const one = page('500')
    one.enters()
    one.keys('<540')
    one.enter()
    one.leave()
    expect([one.field.written, one.field.text]).toEqual([['540'], '540'])
    one.enters()
    one.keys('<54')
    one.server('540')
    one.keys('5')
    one.enter()
    expect([one.field.text, one.field.written]).toEqual(['545', ['540', '545']])
  })

  it('told once for each change: a third price is said again before anything is written over it', () => {
    const one = page('500')
    one.enters()
    one.keys('<510')
    one.server('530')
    one.enter()
    one.server('535')
    one.enter()
    expect([one.field.ends, one.field.written]).toEqual([['told', 'told'], []])
    one.esc()
    expect([one.field.text, one.hand.waits(), one.field.written]).toEqual(['535', false, []])
  })

  it('left after it was told: what is typed waits, and going in and out writes nothing; the next own key is an answer', () => {
    const one = page('500')
    one.enters()
    one.keys('<510')
    one.server('530')
    one.leave()
    expect([one.field.ends, one.field.text, one.hand.free()]).toEqual([['told'], '510', false])
    one.enters()
    one.leave()
    expect([one.field.ends.at(-1), one.field.written]).toEqual(['waits', []])
    one.enters()
    one.keys('<515')
    one.leave()
    expect(one.field.written).toEqual(['515'])
  })

  it('with the cursor in it nothing moves; left without a word it shows what came meanwhile, and writes nothing', () => {
    const one = page('500')
    one.enters()
    one.server('530')
    expect(one.field.text).toBe('500')
    one.leave()
    expect([one.field.text, one.field.written, one.field.ends]).toEqual(['530', [], ['shows']])
    // No hand at the field: it follows the server.
    one.server('540')
    expect(one.field.text).toBe('540')
  })

  it('typed back to what it said, or to what it says now: nothing is meant, nothing is asked', () => {
    const one = page('500')
    one.enters()
    one.keys('<500')
    one.server('530')
    one.leave()
    expect([one.field.ends, one.field.text]).toEqual([['same'], '530'])
    one.enters()
    one.keys('<540')
    one.server('540')
    one.enter()
    expect([one.field.ends.at(-1), one.field.written]).toEqual(['same', []])
  })

  it('refused, it stays typed whatever the server says after it', () => {
    const one = page('500')
    one.enters()
    one.keys('<5x')
    one.leave()
    one.refused()
    one.server('530')
    expect([one.field.text, one.hand.free()]).toEqual(['5x', false])
    one.leave()
    expect(one.field.ends.at(-1)).toBe('told')
  })

  it('refused while somebody else\'s change arrives with the answer: it is told at the next Enter, never written over unseen', () => {
    const one = page('500')
    one.enters()
    one.keys('<540')
    one.enter()
    one.server('530') // the read of their change is faster than the "no"
    one.refused()
    one.field.text = '540'
    one.enter()
    expect([one.field.ends, one.field.written]).toEqual([['write', 'told'], ['540']])
    one.enter()
    expect(one.field.written).toEqual(['540', '540'])
  })

  it('drawn anew after an own save that is still on its way: that one is no news either', () => {
    const one = page('500', { text: '54', began: '500', inside: true, waits: false, wrote: '540' })
    one.server('540')
    one.keys('5')
    one.enter()
    expect([one.field.ends, one.field.written]).toEqual([['write'], ['545']])
  })

  it('drawn anew in the middle: it goes on from what it said when the typing began', () => {
    const one = page('530', { text: '51', began: '500', inside: true, waits: false })
    expect([one.field.text, one.hand.inside()]).toEqual(['51', true])
    one.keys('0')
    one.enter()
    expect([one.field.ends, one.field.written]).toEqual([['told'], []])
  })

  it('an own save of long ago excuses nothing', () => {
    const one = page('500')
    one.enters()
    one.keys('<540')
    one.leave()
    one.wait(60_000)
    one.enters()
    one.keys('<545')
    one.server('540')
    one.enter()
    expect(one.field.ends.at(-1)).toBe('told')
  })
})
