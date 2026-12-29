import { describe, expect, it } from 'vitest'
import { AIM_MS, HAMMER_MS, LOOK_MS, SAME_PLACE_PX, tap, TAPPING_MS, type Press, type Tapping } from './second-tap'

/** `since`: when the part came to its place; left out: it was there before. */
const press = (at: number, part: string | null, more: Partial<Press<string>> = {}): Press<string> => ({ at, x: 200, y: 400, part, name: part ?? '', since: null, ...more })
/** Which of these presses count, one after the other. */
const counted = (...presses: Press<string>[]): boolean[] => {
  let tapping: Tapping<string> | null = null
  return presses.map((one) => {
    const answer = tap(tapping, one)
    tapping = answer.next
    return answer.counts
  })
}
const LEADER = press(0, 'I need my leader')

describe('the second tap of a finger', () => {
  it('does not count for a button that came under it a moment ago', () => {
    expect(counted(LEADER, press(250, 'Someone is hurt', { since: 200 }))).toEqual([true, false])
    // A slow page changes late, and the finger comes back just then.
    expect(counted(LEADER, press(LOOK_MS - 1, 'Someone is hurt', { since: LOOK_MS - 100 }))).toEqual([true, false])
    // The first tap hit nothing that can be pressed, or a little beside.
    expect(counted(press(0, null), press(200, 'Confirm', { since: 100, x: 215, y: 380 }))).toEqual([true, false])
  })
  it('a first press counts at once: also on the red button that came this very moment, after another place or a pause', () => {
    expect(counted(press(0, 'Someone is hurt', { since: 0 }))).toEqual([true])
    expect(counted(LEADER, press(120, 'Someone is hurt', { since: 110, x: 200 + SAME_PLACE_PX + 1 }))).toEqual([true, true])
    expect(counted(LEADER, press(LOOK_MS, 'Someone is hurt', { since: LOOK_MS - 10 }))).toEqual([true, true])
  })
  it('a hand that knows its menu is quick enough: the line has been there for a moment', () => {
    expect(counted(press(0, 'More'), press(60 + AIM_MS, 'Rename', { since: 60 }))).toEqual([true, true])
    expect(counted(press(0, 'More'), press(59 + AIM_MS, 'Rename', { since: 60 }))).toEqual([true, false])
  })
  it('real work is never eaten: what was there before may be pressed as fast as a hand can', () => {
    // Two keys of a number pad, hit near the line between them; the row below; a stepper.
    expect(counted(press(0, '1'), press(70, '2', { x: 209 }), press(140, '3', { x: 218 }))).toEqual([true, true, true])
    expect(counted(press(0, 'row 1'), press(90, 'row 2', { y: 412 }), press(180, 'row 1'))).toEqual([true, true, true])
    expect(counted(press(0, '+'), press(60, '+'), press(120, '+'))).toEqual([true, true, true])
    // Drawn anew with the same words.
    expect(counted(press(0, 'a', { name: 'Next' }), press(120, 'b', { name: 'Next', since: 100 }))).toEqual([true, true])
    // The same words in the window that opened are another button: nobody deletes with two quick taps.
    expect(counted(press(0, 'a', { name: 'Delete', within: 'menu' }), press(180, 'b', { name: 'Delete', within: 'window', since: 60, kind: 'BUTTON red' }))).toEqual([true, false])
    expect(counted(press(0, 'a', { name: 'Delete' }), press(180, 'b', { name: 'Delete', within: 'window', since: 60 }))).toEqual([true, false])
    expect(counted(press(0, 'a', { name: 'Next', within: 'window' }), press(180, 'b', { name: 'Next', within: 'window', since: 60 }))).toEqual([true, true])
    // Two parts without words are two parts.
    expect(counted(press(0, 'a', { name: '' }), press(120, 'b', { name: '', since: 100 }))).toEqual([true, false])
  })
  it('tapping on and on is one tapping; a pause ends it, and who still taps after a second and a half means it', () => {
    const away = (at: number) => press(at, 'Delete', { since: 200 })
    expect(counted(press(0, 'More'), away(300), away(600), away(900), away(1_200), away(HAMMER_MS))).toEqual([true, false, false, false, false, true])
    expect(counted(press(0, 'More'), away(300), away(300 + TAPPING_MS))).toEqual([true, false, true])
    // Seconds after the press: the tapping began when the finger came back.
    const late = (at: number) => press(at, 'Delete', { since: 1_700 })
    expect(counted(press(0, 'More'), late(1_980), late(2_300), late(2_600), late(2_900), late(3_200), late(1_980 + HAMMER_MS))).toEqual([true, false, false, false, false, false, true])
    expect(counted(press(0, 'More'), late(1_700 + AIM_MS))).toEqual([true, true])
  })
  it('one line after the other out of a list: never two by accident, and a quick hand is not held', () => {
    const remove = (at: number, line: string, since: number | null) => press(at, `Remove ${line}`, { since, kind: 'BUTTON icon' })
    // Four presses in a second; the next line comes 30 ms after each one that counted.
    expect(counted(remove(0, 'a', null), remove(250, 'b', 30), remove(500, 'b', 30), remove(750, 'c', 530), remove(1_000, 'c', 530))).toEqual([true, false, true, false, true])
  })
  it('a press on nothing always passes: it presses nothing', () => {
    expect(counted(press(0, 'Close'), press(100, null), press(200, 'Delete', { since: 60 }))).toEqual([true, true, false])
  })
})
