/**
 * Cells as plain elements (why: `stamps.tsx`). A cell is a function from the row to an element; `domCell` hands it to the
 * grid, `reactCell` to the cards of a phone, so both draw the same thing. What can be pressed carries `data-act`; the list
 * listens once for all cells (`ManagerList.tsx`).
 */
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { useLayoutEffect, useRef } from 'react'
import { stamp, type IconName, type Tone } from './stamps'
import { besideWords, type Limits } from '../../_shared/leaves'
import { percent } from './format'

export type Drawn = Node | string | null
export type Draw<R> = (row: R) => Drawn
type Child = Node | string | null | undefined | false

/** `h('b', 'am-num', '€18')`: one element with its class and its children. */
export function h(tag: string, cls: string, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  for (const c of children) if (c != null && c !== false) el.append(c)
  return el
}
export function attrs<E extends Element>(el: E, values: Record<string, string | null | undefined>): E {
  for (const [k, v] of Object.entries(values)) if (v != null) el.setAttribute(k, v)
  return el
}
export const icon = (name: IconName, cls = ''): Element => { const el = stamp(`i-${name}`); if (cls) el.classList.add(...cls.split(' ')); return el }
export function tag(tone: Tone, words: string, title?: string): HTMLElement {
  const el = stamp(`tag-${tone}`) as HTMLElement
  el.textContent = words
  return title ? attrs(el, { title }) : el
}
export const mark = (channel: string): Element => stamp(`ch-${channel.toLowerCase()}`)
/** The words an action's button says to a screen reader, and what it does. */
export const act = <E extends Element>(el: E, what: string, label?: string): E => attrs(el, { 'data-act': what, 'aria-label': label })
export const button = (cls: string, what: string, label: string | undefined, ...children: Child[]) => act(attrs(h('button', cls, ...children), { type: 'button' }), what, label)
/** A name that opens something: dots when it is longer than its place, the whole name on the pointer. */
export const nameButton = (what: string, label: string, words: string) => attrs(button('am-namebtn', what, label, words), { title: words })
/** A name that is only read. */
export const nameWords = (words: string, cls = '') => attrs(h('b', cls, words), { title: words })
/** With the business in front, so that a new tab opens the same one. */
export const link = (href: string, words: string, cls = 'am-name') => attrs(h('a', cls, words), { href: workspaceHref(browserWorkspaceId(), href), title: words })
/** Two lines: the value, and a small word under it. */
export const twoLines = (first: Child, second: Child, end = true) => h('span', `am-two${end ? ' am-end' : ''}`, first, second && attrs(h('em', '', second), { title: typeof second === 'string' ? second : null }))
/** What a sale leaves for ads: the number Nexus works with, and under it the other one with its name. `first` draws the number, for a cell that can be pressed. */
export const losesCell = (l: Limits | null, first: (words: string) => Child = (w) => h('span', 'am-num', w)) => (!l ? muted('–') : besideWords(l) ? twoLines(first(percent(l.first, 0)), besideWords(l)) : first(percent(l.first, 0)) as HTMLElement)
export const muted = (words: string, title?: string) => attrs(h('span', 'am-muted', words), { title })

const nodeOf = (x: Drawn): Node => (x == null ? document.createTextNode('') : typeof x === 'string' ? document.createTextNode(x) : x)

/** A cell renderer of the grid that is no component: it makes the element and is done. */
export function domCell<R>(draw: Draw<R>) {
  return class {
    private box!: HTMLElement
    init(p: { data?: R }) { this.box = document.createElement('span'); this.box.className = 'am-cell'; this.paint(p) }
    private paint(p: { data?: R }) { this.box.replaceChildren(nodeOf(p.data == null ? null : draw(p.data))) }
    getGui() { return this.box }
    refresh(p: { data?: R }) { this.paint(p); return true }
  }
}
/** The same drawing inside a component: a card of the phone. */
export function reactCell<R>(draw: Draw<R>) {
  return function Cell({ data }: { data?: R }) {
    const ref = useRef<HTMLSpanElement>(null)
    useLayoutEffect(() => { ref.current?.replaceChildren(nodeOf(data == null ? null : draw(data))) }, [data])
    return <span ref={ref} className="am-cell" />
  }
}
