import { describe, expect, it } from 'vitest'
import { htmlParts, partChanges, richParts } from './html-parts.js'
import { htmlWords, sameHtml, sameWords } from './same-html.js'

const words = (html: string) => htmlParts(html).map((p) => `${p.kind} ${p.words}`)

describe('links, pictures and embedded parts of a description', () => {
  it('reads a tag as a browser does: quotes, no quotes, capitals, signs as numbers, a sign ">" inside a value', () => {
    expect(words(`<A HREF=https://a.example/x>one</A> <a title="a > b" href='&#104;ttps:&#x2F;/b.example/?q=1&amp;r=2'>two <b>words</b></a> <a\nhref = "java\nscript:go()">three</a> <a name="top">no link</a>`))
      .toEqual(['link “one”: https://a.example/x', 'link “two words”: https://b.example/?q=1&r=2', 'link “three”: javascript:go()'])
  })
  it('pictures with their other sizes, behind a part, and as a link without words', () => {
    expect(words('<img src="https://a.example/1.png" srcset="https://a.example/1.png 1x, https://b.example/2.png 2x" alt="A coat"><div style="background: url(&quot;https://b.example/3.png&quot;)"></div><a href="/x"><img src="//b.example/4.png"></a>'))
      .toEqual(['picture https://a.example/1.png, other sizes https://b.example/2.png (“A coat”)', 'picture https://b.example/3.png (“behind a div”)', 'link “a picture”: /x', 'picture //b.example/4.png'])
  })
  it('frames, scripts, forms, sheets, a page that sends the buyer away, code on a part, an address in any other place', () => {
    expect(words('<iframe src="https://f.example"></iframe><script>if (a < b) { go("<a href=1>") }</script><form action="https://g.example/pay"></form><style>p{display:none}</style><meta http-equiv="refresh" content="0;url=https://h.example"><p onclick="go()" data-go="https://i.example">x</p>'))
      .toEqual(['embed a frame: https://f.example', 'embed a script: if (a < b) { go("<a href=1>") }', 'embed a form: https://g.example/pay', 'embed a style sheet: p{display:none}', 'embed a page setting: 0;url=https://h.example', 'embed code that runs on a p: go()', 'embed an address in data-go of a p: https://i.example'])
  })
  it('what hides from the reader of tags still shows: an open quote in a comment, a half tag, an address in the text', () => {
    expect(words('<!-- <a title=" --><img src=https://evil.example/x.png> <b title="').join()).toContain('https://evil.example/x.png')
    expect(words('<a href="https://evil.example/half').join()).toContain('https://evil.example/half')
    expect(words('<p>See https://c.example/page, or not.</p>')).toEqual(['link an address in the text: https://c.example/page'])
    expect(words('')).toEqual([])
  })
  it('a very long and broken text is read in a moment', () => {
    const began = Date.now()
    htmlParts('<a href='.repeat(20_000)); htmlParts('<a href="x'.repeat(20_000)); htmlParts('<'.repeat(200_000)); htmlParts('<a =a =a '.repeat(20_000))
    expect(Date.now() - began).toBeLessThan(5_000)
  })
  it('only what changed is a change: pairs by the words of a link, then by its address; another place in the text is none', () => {
    const before = htmlParts('<a href="/1">guide</a><a href="/2">sizes</a><a href="/3">help</a><img src="/a.png" alt="A">'), after = htmlParts('<img src="/a.png" alt="A"><a href="/3">help</a><a href="/9">guide</a><a href="/2">all sizes</a><img src="/b.png">')
    expect(partChanges(before, after)).toEqual([{ kind: 'link', from: '“guide”: /1', to: '“guide”: /9' }, { kind: 'link', from: '“sizes”: /2', to: '“all sizes”: /2' }, { kind: 'picture', from: null, to: '/b.png' }])
    expect(partChanges(after, [])).toHaveLength(5)
    expect(partChanges(before, before)).toEqual([])
  })
  it('the links of a rich text; a value that cannot be read has none', () => {
    expect(richParts(JSON.stringify({ type: 'root', children: [{ type: 'paragraph', children: [{ type: 'link', url: 'https://a.example', children: [{ type: 'text', value: 'a', bold: true }, { type: 'text', value: ' b' }] }] }] })).map((p) => p.words)).toEqual(['“a b”: https://a.example'])
    expect(richParts('{')).toEqual([])
    expect(richParts(null)).toEqual([])
  })
})

describe('the same description', () => {
  it('a link or a bold word takes no space of its own; a new paragraph does', () => {
    expect(htmlWords('<p>See the <a href="/x">guide</a>.</p><p><b>N</b>ew</p>')).toBe('See the guide. New')
    expect(sameWords('<p>See the guide.</p>', '<p>See the <a href="/x">guide</a>.</p>')).toBe(true)
    expect(sameHtml('<p>See the guide.</p>', '<p>See the <a href="/x">guide</a>.</p>')).toBe(false)
    expect(sameHtml('<p>A &amp; B<br /></p>', '<p>A & B<br></p>\n')).toBe(true)
  })
})
