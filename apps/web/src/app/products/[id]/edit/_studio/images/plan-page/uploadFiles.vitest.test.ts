import { describe, expect, it } from 'vitest'
import { pool, sortFiles } from './uploadFiles'

const file = (name: string, type: string, size = 1000) => ({ name, type, size })
describe('the files of an upload', () => {
  it('takes the photos and says a word about every other file', () => {
    const { take, left } = sortFiles([file('front.jpg', 'image/jpeg'), file('ride.mp4', 'video/mp4'), file('info.pdf', 'application/pdf'), file('phone.heic', ''), file('huge.jpg', 'image/jpeg', 61 * 1024 * 1024)])
    expect(take.map(f => f.name)).toEqual(['front.jpg'])
    expect(left).toEqual(['ride.mp4 is a video. Add it under Edit library, Videos.', 'info.pdf is not a photo (use JPG, PNG or WebP).',
      'phone.heic is an iPhone photo (HEIC). No channel takes it. Save it as JPG first.', 'huge.jpg is 61 MB. Nexus takes photos up to 50 MB.'])
  })
  it('sends four at a time, in order, and goes on after one fails', async () => {
    const uploads = pool(4), started: number[] = [], ends: Array<() => void> = []
    let now = 0, most = 0
    const all = Array.from({ length: 6 }, (_, i) => uploads.add(async () => { started.push(i); most = Math.max(most, ++now); await new Promise<void>(resolve => ends.push(resolve)); now--; if (i === 1) throw new Error('broke'); return i }))
    const settled = Promise.allSettled(all)
    await Promise.resolve()
    expect(started).toEqual([0, 1, 2, 3])
    while (ends.length || now) { ends.shift()?.(); await new Promise(resolve => setTimeout(resolve, 0)) }
    expect((await settled).map(r => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'])
    expect(most).toBe(4)
  })
})
