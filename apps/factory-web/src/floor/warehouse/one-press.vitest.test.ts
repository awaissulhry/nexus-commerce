import { act, createElement, Fragment, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TaskOutcome } from '../tasks/shared/task-api'
import { useOnePress } from './one-press'
import { WaitingPresses, type PressStorage } from './waiting-press'

/** One press over a bad network, its page opened again and again: the numbers, the name and the photo stay with it, and it goes once. */
const container = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} })
})
const storage = (): PressStorage => {
  const kept = new Map<string, string>()
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } as PressStorage
}
interface Shown {
  readonly text: string
  readonly photo: Blob | null
  readonly say: () => void
}
let network = false
let sent: { readonly body: unknown; readonly key: string }[] = []
let finished: { readonly photo: Blob | null; readonly first: boolean }[] = []
let shown: Shown
const start: { text: string; photo: Blob | null } = { text: '', photo: null }

function Page({ presses }: { readonly presses: WaitingPresses }) {
  const [text, setText] = useState(start.text)
  const [photo, setPhoto] = useState<Blob | null>(start.photo)
  const press = useOnePress<{ text: string }, null>({
    presses,
    of: { person: 'w-1', what: 'words', id: 'door', path: '/floor/receive?new=1', name: text },
    typed: { text },
    photos: photo ? [photo] : [],
    kept: (kept) => {
      setText((kept.typed as { text: string }).text)
      setPhoto(presses.photosOf(kept.key)[0] ?? null)
    },
    send: async (body, key) => {
      if (!network) return { ok: false, problem: { kind: 'offline' } } as TaskOutcome<null>
      sent.push({ body, key })
      return { ok: true, value: null } as TaskOutcome<null>
    },
    done: (_, first) => void finished.push({ photo, first }),
    failed: () => null,
    noAnswer: () => undefined,
  })
  shown = { text, photo, say: () => press.say({ text }) }
  return createElement(Fragment)
}
let root: Root | null = null
const open = async (presses: WaitingPresses) => {
  root = createRoot(container() as unknown as Element)
  await act(async () => root!.render(createElement(Page, { presses })))
}
const leave = async () => {
  await act(async () => root?.unmount())
  root = null
}
const pressed = async (presses: WaitingPresses, photo: Blob | null) => {
  Object.assign(start, { text: 'Demo tannery', photo })
  await open(presses)
  await act(async () => shown.say())
  await leave()
  Object.assign(start, { text: '', photo: null })
}
afterEach(async () => {
  await leave()
  network = false
  sent = []
  finished = []
})

describe('a press that waits, its page opened again', () => {
  it('twice without a network: the words, the name and the photo are still there, and go once', async () => {
    const presses = new WaitingPresses(storage())
    const photo = new Blob(['x'])
    await pressed(presses, photo)
    for (let time = 0; time < 2; time++) {
      await open(presses)
      expect(shown).toMatchObject({ text: 'Demo tannery', photo })
      expect(presses.getSnapshot().waiting).toMatchObject([{ name: 'Demo tannery', typed: { text: 'Demo tannery' } }])
      if (time === 0) await leave()
    }
    network = true
    await act(async () => presses.beat('w-1'))
    expect(sent.map((one) => one.body)).toEqual([{ text: 'Demo tannery' }])
    expect(finished).toEqual([{ photo, first: true }])
    expect(presses.getSnapshot().waiting).toEqual([])
  })

  it('the app loaded anew twice: the words and the name stay; a device keeps no photo', async () => {
    const device = storage()
    await pressed(new WaitingPresses(device), new Blob(['x']))
    for (let time = 0; time < 2; time++) {
      const presses = new WaitingPresses(device)
      await open(presses)
      expect(shown).toMatchObject({ text: 'Demo tannery', photo: null })
      expect(presses.getSnapshot().waiting).toMatchObject([{ name: 'Demo tannery', typed: { text: 'Demo tannery' } }])
      await leave()
    }
  })
})
