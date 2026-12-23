import { describe, expect, it } from 'vitest'
import { heldPhotos } from './claim-photos'

/** The photos of a complaint, chosen before it is sent: only photos, each once, never sent before the case is there. */
const file = (name: string, type: string, size = 1_000) => ({ name, type, size })

describe('photos of a complaint', () => {
  it('takes photos; another file is listed with why and does not go', () => {
    const { held, leftOut } = heldPhotos([], [file('seam.jpg', 'image/jpeg'), file('note.pdf', 'application/pdf')], (index) => `k${index}`)
    expect(leftOut).toBe(0)
    expect(held.map((one) => [one.name, one.problem?.key ?? null, one.state])).toEqual([
      ['seam.jpg', null, 'held'],
      ['note.pdf', 'files.problem.photo', 'held'],
    ])
  })
  it('the same photo is there once', () => {
    const first = heldPhotos([], [file('seam.jpg', 'image/jpeg')], () => 'a').held
    expect(heldPhotos(first, [file('seam.jpg', 'image/jpeg')], () => 'b').held).toHaveLength(1)
  })
})
