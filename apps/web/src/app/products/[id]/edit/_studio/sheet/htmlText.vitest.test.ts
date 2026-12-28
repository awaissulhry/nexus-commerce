import { describe, expect, it } from 'vitest'

import { htmlHasTags, wordsOfHtml } from './htmlText'

describe('the words of a description', () => {
  it('drops the tags, keeps the words apart, and reads the entities', () => {
    expect(wordsOfHtml('<p><strong>Touring</strong> jacket.</p><ul><li>Warm &amp; dry</li><li>CE</li></ul>')).toBe('Touring jacket. Warm & dry CE')
    expect(wordsOfHtml('<style>p { color: red }</style><p>One<br/>two</p>')).toBe('One two')
  })
  it('a "<" in plain text is not a tag', () => {
    expect(htmlHasTags('3 < 4 and 5 > 2')).toBe(false)
    expect(htmlHasTags(null)).toBe(false)
    expect(htmlHasTags('<p>x</p>')).toBe(true)
  })
  it('a tag cut by the length limit does not show', () => {
    expect(wordsOfHtml(`<p>${'a'.repeat(1190)}</p><img src="x.png">`)).toBe('a'.repeat(1190))
  })
  it('a text that is only pictures has no words', () => {
    expect(wordsOfHtml('<img src="x.png"><br>')).toBe('')
  })
})
