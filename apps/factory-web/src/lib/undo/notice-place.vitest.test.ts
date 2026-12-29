import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActNotice, onlyDone } from './notice-place'

const line = createElement('p', null, 'The line')
const drawn = (props: { done: boolean; onSaid?: () => void }) => renderToStaticMarkup(createElement(ActNotice, { words: 'Minimum created.', onSaid: props.onSaid, done: props.done, children: line }))

describe('where the word after an act stands', () => {
  it('only "it is done" goes to the foot; a link, lines, a refusal keep it on the page', () => {
    expect(onlyDone({ tone: 'success' })).toBe(true)
    expect(onlyDone({ tone: 'success', lines: [] })).toBe(true)
    for (const notice of [{ tone: 'danger' }, { tone: 'info' }, { tone: 'success', link: { href: '/x' } }, { tone: 'success', href: '/x' }, { tone: 'success', lines: ['one'] }]) expect(onlyDone(notice)).toBe(false)
  })
  it('done: the line is never drawn; all else is; and without a way to take it away the line stays', () => {
    expect(drawn({ done: true, onSaid: () => undefined })).toBe('')
    expect(drawn({ done: false, onSaid: () => undefined })).toContain('The line')
    expect(drawn({ done: true })).toContain('The line')
  })
})
