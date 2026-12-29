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
      if (value !== field.server) hand.hears(value)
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

  describe('there and back: 6, then 8, then 6 again is meant', () => {
    it('the cursor stays in the last line after Enter: the old number typed again is written', () => {
      const one = page('6')
      one.enters()
      for (const [text, all] of [['8', ['8']], ['6', ['8', '6']], ['8', ['8', '6', '8']]] as const) {
        one.keys(`<${text}`)
        one.enter()
        one.server(text)
        expect([one.field.written, one.field.text]).toEqual([all, text])
      }
      // The same again is nothing meant, as ever.
      one.keys('<8')
      one.enter()
      expect([one.field.ends.at(-1), one.field.written.length]).toEqual(['same', 3])
    })

    it('on a slow line, the first save still on its way: the number the server still says is written after it, also when the cursor left and came back', () => {
      for (const how of ['enter', 'leave'] as const) {
        const one = page('6')
        one.enters()
        one.keys('<8')
        one[how]()
        if (how === 'leave') one.enters()
        one.keys('<6')
        one[how]()
        expect([one.field.written, one.field.text], how).toEqual([['8', '6'], '6'])
        one.server('8')
        one.server('6')
        expect(one.field.text, how).toBe('6')
      }
    })

    it('the answer was lost and the save had arrived: the old number is written, and somebody else’s that came instead is told', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.refused()
      one.server('8')
      one.keys('<6')
      one.enter()
      expect([one.field.written, one.field.text]).toEqual([['8', '6'], '6'])
      const two = page('6')
      two.enters()
      two.keys('<8')
      two.enter()
      two.refused()
      two.server('7')
      two.keys('<6')
      two.enter()
      expect([two.field.ends.at(-1), two.field.written, two.field.text]).toEqual(['told', ['8'], '6'])
    })

    it('refused, or nobody knows: Enter writes it again, and back to what the server still says is meant too, for the first may have arrived', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.refused()
      one.enter()
      expect(one.field.written).toEqual(['8', '8'])
      one.refused()
      one.keys('<6')
      one.enter()
      expect(one.field.written).toEqual(['8', '8', '6'])
    })

    it('the cursor stays for minutes after the own save: it is no change of somebody else', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.server('8')
      one.wait(5 * 60_000)
      one.keys('<9')
      one.enter()
      expect([one.field.ends, one.field.written]).toEqual([['write', 'write'], ['8', '9']])
    })

    it('left and come back while the save is on its way, and somebody else’s arrives: the old number typed again is told, not dropped', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.leave()
      one.enters()
      one.keys('<6')
      one.server('9')
      one.enter()
      expect([one.field.ends.at(-1), one.field.text]).toEqual(['told', '6'])
    })

    it('left, and somebody else changed it since: the own number typed again is meant', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.server('8')
      one.leave()
      one.server('9')
      one.enters()
      one.keys('<8')
      one.enter()
      expect(one.field.written).toEqual(['8', '8'])
    })

    it('told that it is theirs now, the number of before is typed: it is an answer, and written', () => {
      const one = page('6')
      one.enters()
      one.keys('<7')
      one.server('9')
      one.enter()
      expect(one.field.ends).toEqual(['told'])
      one.keys('<6')
      one.enter()
      expect(one.field.written).toEqual(['6'])
    })

    it('8, 6, 8 on a slow line, the last typed after the first has arrived: the last one is written, and no own number is called somebody else’s', () => {
      const one = page('5')
      one.enters()
      for (const text of ['8', '6']) {
        one.keys(`<${text}`)
        one.enter()
      }
      one.server('8')
      one.keys('<8')
      one.enter()
      expect([one.field.written, one.field.ends]).toEqual([['8', '6', '8'], ['write', 'write', 'write']])
      one.server('6')
      one.keys('<7')
      one.enter()
      expect(one.field.ends.at(-1)).toBe('write')
    })

    it('the own save arrived, and somebody else puts back the number of before, under the cursor: it is told', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.server('8')
      one.server('6')
      one.keys('<7')
      one.enter()
      expect([one.field.ends.at(-1), one.field.written]).toEqual(['told', ['8']])
    })

    it('what is on its way excuses nobody for ever: after half a minute the number of before is somebody else’s again', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.wait(60_000)
      one.keys('<6')
      one.enter()
      expect(one.field.ends.at(-1)).toBe('same')
    })

    it('somebody else’s came so fast that the own number was never read: the number of before typed again is told, not dropped', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.server('9')
      one.keys('<6')
      one.enter()
      expect([one.field.ends.at(-1), one.field.text]).toEqual(['told', '6'])
    })

    it('refused, and nobody knows for minutes: back to what the server still says is meant, once', () => {
      const one = page('6')
      one.enters()
      one.keys('<8')
      one.enter()
      one.refused()
      one.wait(5 * 60_000)
      one.keys('<6')
      one.enter()
      expect(one.field.written).toEqual(['8', '6'])
      one.wait(5 * 60_000)
      one.keys('<6')
      one.enter()
      expect([one.field.ends.at(-1), one.field.written.length]).toEqual(['same', 2])
    })

    it('somebody else writes after the own save, under the cursor: what the field shows typed again gives way to theirs, anything else is told', () => {
      const own = () => {
        const one = page('6')
        one.enters()
        one.keys('<8')
        one.enter()
        one.server('8')
        one.server('9')
        expect(one.field.text).toBe('8')
        return one
      }
      const same = own()
      same.keys('<8')
      same.enter()
      expect([same.field.ends.at(-1), same.field.text]).toEqual(['same', '9'])
      const back = own()
      back.keys('<6')
      back.enter()
      expect([back.field.ends.at(-1), back.field.text, back.field.written]).toEqual(['told', '6', ['8']])
    })
  })
})
