import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { calloutProblems, CALLOUTS_MAX, type Callout } from '@nexus/factory-domain/product/images/rules'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import type { PictureView } from './api'
import { designScreen } from './fixtures'
import { addPin, arrowStep, calloutsToSend, clampPin, isUnsent, livePins, mergePins, movePin, outPins, PIN_WORDS_MAX, pinsOf, putBack, setWords, settleWords, takeOut, type Pin } from './pins-model'
import { PinsPanel, type PinsWindowModel } from './view/PinsWindow'

/**
 * owr-s4-7 (round 38 "Pins on the picture", prototype techpack.js techPinWin + techPinAdd/Move/Out/Back; brief § 7.4) — the ONE pins
 * editor: place, move (drag and the arrow keys), words, take out and keep, put back, the limits, what ONE PATCH sends (always what the
 * database keeps), and the window's face. Written, not run (Owner rule: checks at the end).
 */

const callouts = (list: Partial<Callout>[]): Callout[] => list.map((entry, index) => ({ n: index + 1, x: '0.5', y: '0.5', text: `Pin ${index + 1}`, ...entry }))
const NOW = '2026-11-30T09:15:00.000Z'
const ok = (result: ReturnType<typeof addPin>) => {
  if ('refused' in result) throw new Error(result.refused)
  return result
}

describe('the pins of a picture', () => {
  it('reads the shares as percent, keeps each stored number (the PDF prints it) and a pin taken out with its time', () => {
    const pins = pinsOf(callouts([{ n: 4, x: '0.25', y: '0.75' }, { n: 2, x: '0.6', y: '0.3', out: true, outAt: NOW }]))
    expect(pins.map((pin) => [pin.n, pin.x, pin.y, pin.out])).toEqual([
      [2, 60, 30, true],
      [4, 25, 75, false],
    ])
    expect(livePins(pins).map((pin) => pin.n)).toEqual([4])
    expect(outPins(pins)[0]).toMatchObject({ n: 2, outAt: NOW, stored: 'Pin 2' })
  })
  it('a new pin takes the number after the highest of ALL (those taken out too), is a draft, and is nudged off a pin already there', () => {
    const pins = pinsOf(callouts([{ x: '0.5', y: '0.5' }, { out: true, outAt: NOW }]))
    const made = ok(addPin(pins, 50, 50))
    expect(made.added).toMatchObject({ n: 3, x: 55, y: 55, text: '', draft: true })
    expect(ok(addPin([], 1, 120)).added).toMatchObject({ x: 3, y: 97 })
  })
  it('refuses a 21st pin in place on one picture, and the 61st pin in all', () => {
    const twenty = pinsOf(callouts(Array.from({ length: 20 }, (_, index) => ({ x: String(((index % 10) + 1) / 20), y: String((Math.floor(index / 10) + 1) / 4) }))))
    expect(addPin(twenty, 10, 10)).toEqual({ refused: 'pins.say.full' })
    const sixty = pinsOf(callouts(Array.from({ length: CALLOUTS_MAX }, (_, index) => (index < 5 ? {} : { out: true as const, outAt: NOW }))))
    expect(addPin(sixty, 10, 10)).toEqual({ refused: 'pins.say.fullAll' })
  })
  it('a move stays inside the picture (3–97 %, one decimal); the arrow keys step 1, with Shift 5', () => {
    const pins = pinsOf(callouts([{ x: '0.5', y: '0.5' }]))
    expect(movePin(pins, 'pin-1', 120, -4)[0]).toMatchObject({ x: 97, y: 3 })
    expect(movePin(pins, 'pin-1', 33.333, 66.666)[0]).toMatchObject({ x: 33.3, y: 66.7 })
    expect(arrowStep('ArrowLeft', false)).toEqual({ dx: -1, dy: 0 })
    expect(arrowStep('ArrowDown', true)).toEqual({ dx: 0, dy: 5 })
    expect(arrowStep('Enter', false)).toBeNull()
    expect(clampPin(2)).toBe(3)
  })
  it('words: at most 80 characters, one line; a pin the picture keeps never loses its words when its field is emptied', () => {
    const pins = pinsOf(callouts([{ text: 'Doppia cucitura' }]))
    expect(setWords(pins, 'pin-1', 'x'.repeat(120))[0]!.text.length).toBe(PIN_WORDS_MAX)
    expect(setWords(pins, 'pin-1', 'a\nb')[0]!.text).toBe('a b')
    expect(settleWords(setWords(pins, 'pin-1', '   '), 'pin-1')[0]!.text).toBe('Doppia cucitura')
  })
  it('take out keeps the pin with its number and time; a draft with no words simply goes; put back drops both, refused at 20', () => {
    const pins = pinsOf(callouts([{}, {}]))
    const out = takeOut(pins, 'pin-2', NOW)
    expect(out.find((pin) => pin.n === 2)).toMatchObject({ out: true, outAt: NOW })
    const draft = ok(addPin(pins, 20, 20))
    expect(takeOut(draft.pins, draft.added.key, NOW).some((pin) => pin.key === draft.added.key)).toBe(false)
    const back = putBack(out, 'pin-2')
    if ('refused' in back) throw new Error('refused')
    expect(back.pins.find((pin) => pin.n === 2)).toMatchObject({ out: false, outAt: null })
    const full = [...pinsOf(callouts(Array.from({ length: 20 }, () => ({})))), { ...out[1]!, n: 21, key: 'pin-21' }]
    expect(putBack(full, 'pin-21')).toEqual({ refused: 'pins.say.fullBack' })
  })
})

describe('what ONE PATCH sends', () => {
  it('a new pin without words is not sent (the database keeps none); with words it is', () => {
    const pins = pinsOf(callouts([{}]))
    const made = ok(addPin(pins, 30, 40))
    expect(isUnsent(made.added)).toBe(true)
    expect(calloutsToSend(made.pins).map((callout) => callout.n)).toEqual([1])
    const worded = setWords(made.pins, made.added.key, 'Zip: 14 cm')
    expect(calloutsToSend(worded).map((callout) => [callout.n, callout.x, callout.y, callout.text])).toEqual([
      [1, '0.5', '0.5', 'Pin 1'],
      [2, '0.3', '0.4', 'Zip: 14 cm'],
    ])
  })
  it('sends shares with at most 4 decimals and pins taken out with their time — always what the database keeps (calloutProblems)', () => {
    let pins: Pin[] = pinsOf(callouts([{ x: '0.1234', y: '0.9876' }, {}, {}]))
    pins = movePin(pins, 'pin-2', 12.345, 87.654)
    pins = takeOut(pins, 'pin-3', NOW)
    pins = setWords(ok(addPin(pins, 70, 20)).pins, 'pin-4', 'Etichetta qui')
    const sent = calloutsToSend(pins)
    expect(sent.every((callout) => /^(0(\.\d{1,4})?|1(\.0{1,4})?)$/.test(callout.x) && /^(0(\.\d{1,4})?|1(\.0{1,4})?)$/.test(callout.y))).toBe(true)
    expect(sent.find((callout) => callout.n === 3)).toMatchObject({ out: true, outAt: NOW })
    expect(sent.find((callout) => callout.n === 1)).not.toHaveProperty('out')
    // A pin read near the edge is sent where it is (only a move clamps it).
    expect(sent.find((callout) => callout.n === 1)).toMatchObject({ x: '0.123', y: '0.988' })
    expect(calloutProblems(sent)).toEqual([])
  })
  it('a new read keeps the drafts the picture does not know yet and the words being typed', () => {
    const local = setWords(ok(addPin(pinsOf(callouts([{ text: 'Vecchio' }])), 20, 20)).pins, 'pin-1', 'Nuovo, scritto ora')
    const fresh = pinsOf(callouts([{ text: 'Vecchio', x: '0.6' }]))
    const merged = mergePins(fresh, local, 'pin-1')
    expect(merged.map((pin) => [pin.n, pin.text, pin.x])).toEqual([
      [1, 'Nuovo, scritto ora', 60],
      [2, '', 20],
    ])
    expect(mergePins(fresh, local, null)[0]!.text).toBe('Vecchio')
  })
})

// ---- the window's face (its body: the DS Modal draws nothing on the server) ----------------------------------------------------

const pictures = (): PictureView[] => {
  const part = designScreen.cases.find((entry) => entry.id === 'owner')!.model.gallery!.part
  if (part.status !== 'ready') throw new Error('not ready')
  return part.value.pictures.filter((picture) => picture.view === 'FRONT' || picture.view === 'BACK')
}
const panel = (over: Partial<PinsWindowModel> = {}, locale: 'en' | 'it' = 'en') =>
  render(createElement(PinsPanel, { model: { pictures: pictures(), pictureId: pictures()[0]!.id, code: 'DEMO-JKT-01', name: 'Giacca Touring Demo', held: null, busy: false, ...over } }), locale)

describe('the pins window', () => {
  it('Front │ Back, the picture with its numbered pins, the hint, one row per pin with its words and ×, the pins taken out with Put back', () => {
    const html = panel()
    const text = textOf(html)
    for (const words of ['Front', 'Back', 'Tap the picture to place a pin. Drag a pin, or use the arrow keys, to move it.', 'Pins on the front', 'Add a pin', 'One thing for one pin. A few words are enough.', 'Taken out, and kept', 'Put back']) expect(text).toContain(words)
    expect(html).toContain('aria-label="The words of pin 1"')
    expect(html).toContain('aria-label="Take pin 2 out"')
    expect(html).toContain('placeholder="What must the maker know here?"')
    expect(html).toContain('maxLength="80"') // owr-s4-17 (moved pin): React 19 writes the prop's own name (prototype techpack.js:180 maxlength 80)
    expect(html).toContain('aria-label="Pin 1: Doppia cucitura sulla spalla. Drag it, or use the arrow keys, to move it."')
    // A pin taken out is not on the picture and not among the rows.
    expect(html).not.toContain('aria-label="The words of pin 3"')
    expect(text).toContain('Orlo con elastico')
  })
  it('one picture: no Front │ Back switch, "Pins on the picture"', () => {
    const text = textOf(panel({ pictures: [{ ...pictures()[0]!, view: null, caption: 'Collo e polsi' }] }))
    expect(text).toContain('Pins on the picture')
    expect(text).not.toContain('Back')
  })
  it('more than 7 pins: a warning that does not stop; no pin yet: one quiet line', () => {
    const eight = Array.from({ length: 8 }, (_, index) => ({ n: index + 1, x: '0.5', y: '0.5', text: `P${index + 1}` }))
    expect(textOf(panel({ pictures: [{ ...pictures()[0]!, callouts: eight }, pictures()[1]!] }))).toContain('More than 7 pins on one picture. They are hard to read.')
    expect(textOf(panel({ pictures: [{ ...pictures()[0]!, callouts: [] }, pictures()[1]!] }))).toContain('No pin on this picture yet.')
  })
  it('held: the held words instead of the hint, every field disabled, no pin to drag', () => {
    const html = panel({ held: 'The style’s edit rule holds changes.' })
    expect(textOf(html)).toContain('The style’s edit rule holds changes.')
    expect(textOf(html)).not.toContain('Tap the picture to place a pin.')
    expect(html).toContain('disabled=""')
    expect(html).not.toContain('Drag it, or use the arrow keys')
  })
  it('no front or back picture: one line that says where to add them', () => {
    expect(textOf(panel({ pictures: [], pictureId: null }))).toContain('This product has no front or back picture yet. Add them on Overview & variants.')
  })
  it('Italian words', () => {
    const text = textOf(panel({}, 'it'))
    for (const words of ['Davanti', 'Dietro', 'Aggiungi un punto', 'Tolti, e conservati', 'Rimetti']) expect(text).toContain(words)
  })
})

describe('every pins word in en AND it', () => {
  const flat = (locale: string): Set<string> => {
    const keys = new Set<string>()
    const walk = (node: Record<string, unknown>, prefix = '') => {
      for (const [key, value] of Object.entries(node)) {
        if (typeof value === 'object' && value !== null) walk(value as Record<string, unknown>, `${prefix}${key}.`)
        else keys.add(`${prefix}${key}`)
      }
    }
    walk(JSON.parse(readFileSync(join(__dirname, `../../../../../../messages/${locale}/products-gallery.json`), 'utf8')))
    return keys
  }
  it('products-gallery pins.*', () => {
    const used = new Set<string>()
    for (const file of ['pins-model.ts', 'view/PinsWindow.tsx']) for (const match of readFileSync(join(__dirname, file), 'utf8').matchAll(/['`](pins\.[A-Za-z0-9_.]*[A-Za-z0-9_])['`]/g)) used.add(match[1]!)
    for (const side of ['front', 'back', 'picture']) used.add(`pins.on.${side}`)
    expect(used.size).toBeGreaterThan(20)
    for (const locale of ['en', 'it']) expect([...used].filter((key) => !flat(locale).has(key)), locale).toEqual([])
    expect([...flat('en')].filter((key) => key.startsWith('pins.')).sort()).toEqual([...flat('it')].filter((key) => key.startsWith('pins.')).sort())
  })
})
