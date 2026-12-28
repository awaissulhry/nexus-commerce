import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { boxSays, whileTyping } from './percentBox'

describe('a percent box shows what the page will send', () => {
  it('an empty box does not stay: the number that would be sent stands there again', () => {
    expect(whileTyping('', { step: 5, min: 0 })).toBe('back')
    expect(whileTyping(' ', { step: 0.5, min: 2 })).toBe('back')
  })
  it('nor does a text that the page was not told', () => {
    expect(['12,5', '15x', '1 5', '-'].map((t) => whileTyping(t, { step: 5, min: 0 }))).toEqual(['back', 'back', 'back', 'back'])
    expect(whileTyping('2,5,', { step: 0.5, min: 2 })).toBe('back')
  })
  it('a number may be typed letter by letter, with a comma and below zero', () => {
    expect(['3', '30', '300'].map((t) => whileTyping(t, { step: 5, min: 0 }))).toEqual(['stay', 'stay', 'stay'])
    expect(['8', '8,', '8,5', '8.5'].map((t) => whileTyping(t, { step: 0.5, min: 2 }))).toEqual(['stay', 'stay', 'stay', 'stay'])
    expect(['-', '-2', '-20'].map((t) => whileTyping(t, { step: 5, min: -90 }))).toEqual(['minus', 'stay', 'stay'])
  })
  it('left with half a number, the whole one stands there', () => {
    expect([boxSays('12,', 12), boxSays('2,50', 2.5), boxSays('-20', -20)]).toEqual([true, true, true])
    expect([boxSays('-', 0), boxSays('', 3)]).toEqual([false, false])
  })
})

describe('every page of the ads', () => {
  const root = join(__dirname, '..'), files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
  it('takes the box that shows what will be sent, never the shared one bare', () => {
    const bare = files(root).filter((f) => /\bNumberStepper\b/.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f))
    expect(bare).toEqual(['_parts/PercentStepper.tsx'])
  })
})
