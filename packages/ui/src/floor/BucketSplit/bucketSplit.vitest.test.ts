import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { BucketSplit } from './BucketSplit'
import { BUCKET_SPLIT_LABELS as W } from './BucketSplitLabels'
import {
  bucketBalance,
  bucketCanStep,
  bucketHeldReason,
  bucketKeyFromKeyboard,
  bucketResolve,
  bucketRoom,
  bucketSet,
  bucketStep,
  shownBuckets,
  type BucketKey,
} from './bucketSplitModel'

const ALL: BucketKey[] = ['pass', 'hold', 'fail', 'scrap']

describe('BucketSplit rules', () => {
  it('shown buckets: host order, each once, unknown dropped, none = all four', () => {
    expect(shownBuckets()).toEqual(ALL)
    expect(shownBuckets(['scrap', 'pass', 'scrap'])).toEqual(['scrap', 'pass'])
    expect(shownBuckets(['nope' as BucketKey])).toEqual(ALL)
  })

  it('balance: left, balanced, over (free mode)', () => {
    expect(bucketBalance(12, { pass: 8, hold: 2 }, ALL)).toEqual({ total: 12, sum: 10, left: 2, over: 0, state: 'left' })
    expect(bucketBalance(12, { pass: 10, hold: 2 }, ALL).state).toBe('balanced')
    expect(bucketBalance(12, { pass: 12, fail: 3 }, ALL)).toMatchObject({ over: 3, state: 'over' })
    // Hidden buckets do not count.
    expect(bucketBalance(5, { pass: 3, scrap: 2, hold: 9 }, ['pass', 'scrap']).state).toBe('balanced')
    // Bad numbers read as whole units, at least 0.
    expect(bucketBalance(4.9, { pass: 2.7, hold: -3, fail: Number.NaN }, ALL)).toMatchObject({ total: 4, sum: 2, left: 2 })
  })

  it('rest bucket: Good is what the others leave; over only when the count drops', () => {
    expect(bucketResolve(12, { hold: 2, fail: 1 }, ALL, 'pass')).toEqual({ pass: 9, hold: 2, fail: 1, scrap: 0 })
    expect(bucketBalance(12, { hold: 2, fail: 1 }, ALL, 'pass').state).toBe('balanced')
    expect(bucketBalance(2, { hold: 2, fail: 1 }, ALL, 'pass')).toMatchObject({ over: 1, state: 'over' })
    expect(bucketResolve(2, { hold: 2, fail: 1 }, ALL, 'pass').pass).toBe(0)
    // A rest bucket that is not shown is ignored.
    expect(bucketResolve(5, { hold: 1 }, ['hold', 'fail'], 'pass').pass).toBe(0)
  })

  it('steps: +1, +10 stops at the room left, full and zero refused', () => {
    expect(bucketStep(12, { pass: 8 }, ALL, 'hold', 1)).toEqual({ value: { pass: 8, hold: 1, fail: 0, scrap: 0 }, refused: null })
    expect(bucketStep(12, { pass: 8, hold: 1 }, ALL, 'hold', 10).value.hold).toBe(4)
    expect(bucketStep(12, { pass: 12 }, ALL, 'hold', 1).refused).toBe('full')
    expect(bucketStep(12, { pass: 12 }, ALL, 'fail', -1).refused).toBe('zero')
    expect(bucketStep(12, { pass: 12 }, ALL, 'pass', -10).value.pass).toBe(2)
    expect(bucketStep(12, { pass: 3 }, ALL, 'pass', -10).value.pass).toBe(0)
    expect(bucketCanStep(12, { pass: 12 }, ALL, 'pass', 1)).toBe(false)
    expect(bucketCanStep(12, { pass: 12 }, ALL, 'pass', -1)).toBe(true)
  })

  it('steps with a rest bucket: a + takes from the rest; the rest itself is not stepped', () => {
    const r = bucketStep(12, { hold: 0 }, ALL, 'hold', 1, 'pass')
    expect(r.value).toEqual({ pass: 11, hold: 1, fail: 0, scrap: 0 })
    expect(bucketStep(12, { hold: 5 }, ALL, 'fail', 10, 'pass').value).toEqual({ pass: 0, hold: 5, fail: 7, scrap: 0 })
    expect(bucketStep(12, { hold: 12 }, ALL, 'fail', 1, 'pass').refused).toBe('full')
    expect(bucketStep(12, {}, ALL, 'pass', 1, 'pass').refused).toBe('rest')
    expect(bucketRoom(12, { hold: 5, fail: 2 }, ALL, 'scrap', 'pass')).toBe(5)
  })

  it('Home / End: 0 or all the room', () => {
    expect(bucketSet(12, { pass: 4, hold: 3 }, ALL, 'fail', 'max').value.fail).toBe(5)
    expect(bucketSet(12, { pass: 4, hold: 3 }, ALL, 'hold', 'min').value.hold).toBe(0)
    expect(bucketSet(12, {}, ALL, 'pass', 'max', 'pass').refused).toBe('rest')
  })

  it('keyboard: arrows 1, pages the big step, Home / End', () => {
    expect(bucketKeyFromKeyboard('ArrowUp')).toEqual({ kind: 'step', delta: 1 })
    expect(bucketKeyFromKeyboard('ArrowLeft')).toEqual({ kind: 'step', delta: -1 })
    expect(bucketKeyFromKeyboard('PageUp')).toEqual({ kind: 'step', delta: 10 })
    expect(bucketKeyFromKeyboard('PageDown', 5)).toEqual({ kind: 'step', delta: -5 })
    expect(bucketKeyFromKeyboard('End')).toEqual({ kind: 'set', to: 'max' })
    expect(bucketKeyFromKeyboard('a')).toBeNull()
  })

  it('held reason for the host save: the status words, null when it adds up', () => {
    expect(bucketHeldReason(12, { pass: 10 }, ALL, null, W)).toBe('2 left to place · 10 of 12 placed')
    expect(bucketHeldReason(12, { pass: 15 }, ALL, null, W)).toBe('3 over · only 12 counted')
    expect(bucketHeldReason(12, { pass: 12 }, ALL, null, W)).toBeNull()
    expect(bucketHeldReason(12, { hold: 3 }, ALL, 'pass', W)).toBeNull()
  })
})

describe('BucketSplit render', () => {
  const noop = () => {}
  it('free mode: four spin buttons, ±1 and ±10, the status line', () => {
    const html = render(h(BucketSplit, { label: 'Quality check', total: 12, value: { pass: 10 }, onChange: noop }))
    expect(html.match(/role="spinbutton"/g)?.length).toBe(4)
    expect(html).toContain('aria-label="Good plus 10"')
    expect(html).toContain('aria-label="Hold minus 1"')
    expect(html).toContain('2 left to place · 10 of 12 placed')
    expect(html).toContain('data-state="left"')
  })

  it('rest mode (board I21): Good has no steppers, no status line while it adds up', () => {
    const html = render(h(BucketSplit, { label: 'Quality check', total: 12, value: { hold: 1 }, onChange: noop, rest: 'pass', bigStep: null }))
    expect(html.match(/role="spinbutton"/g)?.length).toBe(3)
    expect(html).not.toContain('Good plus 1')
    expect(html).not.toContain('plus 10')
    expect(html).toContain('Good 11, Good is the rest')
    expect(html).not.toContain('nds-bsplit-status')
  })

  it('host words and a subset of buckets (board I30: Pass / Scrapped)', () => {
    const html = render(
      h(BucketSplit, { label: 'Decide', total: 4, value: { scrap: 4 }, onChange: noop, buckets: ['pass', 'scrap'], labels: { names: { pass: 'Pass', scrap: 'Scrapped' }, balanced: (t: number) => `All ${t} decided` } }),
    )
    expect(html).toContain('Scrapped')
    expect(html).not.toContain('Hold')
    expect(html).toContain('All 4 decided')
  })
})
