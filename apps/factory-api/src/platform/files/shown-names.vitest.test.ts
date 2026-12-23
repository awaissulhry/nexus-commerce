import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { withShownNames, type ShownName } from './shown-names'

/** The answer of a portal's or a link's door with the shown names in it: where a name may be put, and where never (made-up files). */

const ours = [1, 2, 3, 4, 5].map((n) => ({ id: newId(), own: `${n}.jpg`, shown: `Photo ${n} of your order 15.jpg` }))
const names = new Map<string, ShownName>(ours.map(({ id, own, shown }) => [id, { own, shown }]))
const fileOf = (n: number) => ours[n - 1]!
const theirs = { id: newId(), originalName: 'IMG_2021.jpg' }
const say = <T>(payload: T, over: ReadonlyMap<string, ShownName> = names): T => withShownNames(payload, over) as T

describe('the shown names in an answer', () => {
  it('1.jpg to 5.jpg on order 15, beside the customer’s own IMG_2021.jpg: each its own name, once, and theirs untouched', () => {
    const answer = { files: [...ours.map(({ id, own }) => ({ id, originalName: own })), theirs] }
    expect(say(answer).files).toEqual([...ours.map(({ id, shown }) => ({ id, originalName: shown })), theirs])
    // A list that has the right names already stays as it is, however often it is looked at.
    expect(say(say(answer))).toEqual(say(answer))
  })

  it('in a sentence: every whole name, never a part of a longer one, never what was just put in', () => {
    const body = 'Look at 5.jpg and (1.jpg), not at IMG_2021.jpg, front-1.jpg, a1.jpg, 11.jpg or 1.jpg2; then 2.jpg.'
    expect(say({ files: [theirs], body }).body).toBe('Look at Photo 5 of your order 15.jpg and (Photo 1 of your order 15.jpg), not at IMG_2021.jpg, front-1.jpg, a1.jpg, 11.jpg or 1.jpg2; then Photo 2 of your order 15.jpg.')
  })

  it('a file of ours that is the end of a shown name, or of a name of theirs with a space', () => {
    const id = newId()
    const over = new Map([[id, { own: '15.jpg', shown: 'Photo 6 of your order 15.jpg' }]])
    const holiday = { id: newId(), originalName: 'Holiday 15.jpg' }
    expect(say({ files: [{ id, originalName: 'Photo 6 of your order 15.jpg' }, holiday], body: 'Holiday 15.jpg and 15.jpg' }, over)).toEqual({
      files: [{ id, originalName: 'Photo 6 of your order 15.jpg' }, holiday],
      body: 'Holiday 15.jpg and Photo 6 of your order 15.jpg',
    })
  })

  it('a file of theirs with the same name as one of ours keeps it; two of ours with one name have each their own', () => {
    const [a, b] = [newId(), newId()]
    const over = new Map([[a, { own: 'photo.jpg', shown: 'Photo 1 of your order 15.jpg' }], [b, { own: 'photo.jpg', shown: 'Photo 2 of your order 15.jpg' }]])
    const mine = { id: newId(), originalName: 'photo.jpg' }
    expect(say([{ id: a, originalName: 'photo.jpg' }, { id: b, originalName: 'photo.jpg', title: 'New: photo.jpg' }, mine], over)).toEqual([
      { id: a, originalName: 'Photo 1 of your order 15.jpg' },
      { id: b, originalName: 'Photo 2 of your order 15.jpg', title: 'New: Photo 2 of your order 15.jpg' },
      mine,
    ])
  })

  it('never in an address, a type, a kind or a state', () => {
    const { id, own } = fileOf(5)
    const url = `https://store.example/made-up/${own}?signature=5.jpg&name=${encodeURIComponent('Photo 5 of your order 15.jpg')}`
    const still = { id, url, previewUrl: url, href: `/api/files/${own}`, door: url, kind: '5.jpg', contentType: '5.jpg', status: '5.jpg' }
    expect(say({ ...still, originalName: own })).toEqual({ ...still, originalName: fileOf(5).shown })
  })

  it('an address in a sentence stays whole; a name with any sign in it is found', () => {
    expect(say({ body: 'See https://store.example/made-up/5.jpg?signature=5.jpg and 5.jpg' }).body).toBe('See https://store.example/made-up/5.jpg?signature=5.jpg and Photo 5 of your order 15.jpg')
    for (const own of ['front-1.jpg', 'Seed Brand [Beta] - 20% + 1/2 {a|b} ^$ (x)? \\ *.png', '(1) jacket.jpg', 'giù, là & qua.pdf']) {
      const over = new Map([[newId(), { own, shown: 'Design 1 of your order 15.png' }]])
      expect(say({ body: `New: ${own}, look` }, over).body, own).toBe('New: Design 1 of your order 15.png, look')
    }
  })

  it('a long word is read fast', () => {
    const { id, own } = fileOf(1)
    for (const body of ['a'.repeat(20_000), 'a.'.repeat(10_000), '1'.repeat(20_000), 'https://'.repeat(2_500)]) {
      const from = performance.now()
      expect(say({ id, originalName: own, body }).body).toBe(body)
      expect(performance.now() - from).toBeLessThan(50)
    }
  })

  it('a long name whose end was cut off for a line of the chat is found beside its file', () => {
    const id = newId()
    const own = `${'Seed Brand Beta jacket front '.repeat(5)}.jpg`
    const args = { fileId: id, fileName: `${own.slice(0, 99).trimEnd()}…`, by: 'FACTORY' }
    expect(say({ event: { key: 'quiet.fileShared', args } }, new Map([[id, { own, shown: 'Photo 1 of your order 15.jpg' }]])).event.args).toEqual({ ...args, fileName: 'Photo 1 of your order 15.jpg' })
  })

  it('a name without an ending: the file’s own name is said, an ordinary word in a sentence stays; a name of several words is found', () => {
    const [scan, long] = [newId(), newId()]
    const over = new Map([[scan, { own: 'scan', shown: 'Document 1 of your order 15.pdf' }], [long, { own: 'Seed Brand Beta (jacket)', shown: 'Document 2 of your order 15.pdf' }]])
    expect(say({ id: scan, originalName: 'scan', body: 'We scan it: Seed Brand Beta (jacket)' }, over)).toEqual({ id: scan, originalName: 'Document 1 of your order 15.pdf', body: 'We scan it: Document 2 of your order 15.pdf' })
  })
})
