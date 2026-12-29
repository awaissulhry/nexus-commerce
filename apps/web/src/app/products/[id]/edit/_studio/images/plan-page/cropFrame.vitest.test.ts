import { describe, expect, it } from 'vitest'
import { framePixels, moveFrame, pullFrame, startFrame, wholeFrame } from './cropFrame'

const round = (f: Record<string, number>) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Math.round(v * 1000) / 1000]))
describe('the crop frame', () => {
  it('a square of a wide photo is as high as the photo, in the middle', () => {
    expect(round({ ...startFrame(1, 3 / 2) })).toEqual({ x: 0.167, y: 0, w: 0.667, h: 1 })
    // A square photo and "1:1": the whole photo would be no crop, and there would be nothing to save.
    expect(wholeFrame(startFrame(1, 1))).toBe(false)
    expect(framePixels(startFrame(1, 1.5), 3000, 2000)).toEqual({ x: 500, y: 0, width: 2000, height: 2000 })
  })
  it('never leaves the photo when it is moved', () => {
    expect(round({ ...moveFrame({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, -1, 2) })).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 })
  })
  it('a corner keeps the other corner where it is, and the shape', () => {
    const f = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }
    expect(round({ ...pullFrame(f, 'nw', { x: 0.4, y: 0.5 }, null, 1) })).toEqual({ x: 0.4, y: 0.5, w: 0.4, h: 0.3 })
    const held = pullFrame(f, 'se', { x: 0.95, y: 0.3 }, 1, 1)
    expect(round({ ...held })).toEqual({ x: 0.2, y: 0.2, w: 0.75, h: 0.75 })
    // Pulled out of the photo: it stops at the edge and stays square.
    expect(round({ ...pullFrame(f, 'se', { x: 3, y: 3 }, 1, 1) })).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 })
    expect(pullFrame(f, 'se', { x: 0, y: 0 }, null, 1).w).toBeGreaterThan(0.04)
  })
  it('knows the whole photo, and stays inside its pixels', () => {
    expect(wholeFrame({ x: 0, y: 0, w: 1, h: 1 })).toBe(true)
    expect(wholeFrame(startFrame(null, 1))).toBe(false)
    expect(framePixels({ x: 0.999, y: 0, w: 0.5, h: 1 }, 100, 80)).toEqual({ x: 99, y: 0, width: 1, height: 80 })
  })
})
