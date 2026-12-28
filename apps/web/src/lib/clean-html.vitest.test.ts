import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanHtml, framedHtml, takenOut } from './clean-html'
import { TinyDOMParser } from './testing/tinyDom'
import { webAddress } from './web-address'

const inBrowser = () => vi.stubGlobal('DOMParser', TinyDOMParser)
afterEach(() => vi.unstubAllGlobals())

describe('shown text is cleaned like saved text', () => {
  it('marks of a description stay as they are', () => {
    inBrowser()
    const text = '<p>One <b>two</b> <em>three</em></p><ul><li>four</li></ul><a href="https://shop.test/a" title="t">five</a>'
    expect(cleanHtml(text)).toBe(text)
  })

  it('only the attributes on the list stay', () => {
    inBrowser()
    expect(cleanHtml('<p class="x" style="color:red" onclick="a()" data-a="1">One</p>')).toBe('<p>One</p>')
    expect(cleanHtml('<span id="x">One</span><br class="y">')).toBe('<span>One</span><br>')
  })

  it('a link stays with http, https and mailto only', () => {
    inBrowser()
    expect(cleanHtml('<a href="mailto:a@shop.test">One</a>')).toBe('<a href="mailto:a@shop.test">One</a>')
    for (const href of ['file:one', 'data:text/plain,one', 'other:one', ' x', '/api/one']) expect(cleanHtml(`<a href="${href}">One</a>`)).toBe('<a>One</a>')
    expect(cleanHtml('<a href="https://shop.test" target="_blank">One</a>')).toContain('rel="noopener noreferrer"')
  })

  it('an unknown element gives its words and goes; a picture goes; what is never words goes with its inside', () => {
    inBrowser()
    expect(cleanHtml('<table><tr><td>One</td></tr></table>')).toBe('One')
    expect(cleanHtml('<p>One<img src="https://shop.test/1.jpg"></p>')).toBe('<p>One</p>')
    expect(cleanHtml('<style>p{color:red}</style><p>One</p><script>two</script>')).toBe('<p>One</p>')
  })

  it('without a browser the marks are shown as typed, never as marks', () => {
    expect(cleanHtml('<p>One & two</p>')).toBe('&lt;p&gt;One &amp; two&lt;/p&gt;')
  })

  it('says what it takes out: pictures, tables, styles, links and marks, each once', () => {
    inBrowser()
    expect(takenOut('<p>One <b>two</b><br/>three</p><!-- four --><p data-a="1" id="x">five</p>')).toBeNull()
    expect(takenOut('<p>One<img src="a"></p><table><tbody><tr><td>two</td></tr></tbody></table>')).toEqual({ words: '1 picture and 1 table', one: false })
    expect(takenOut('<img src="a">')).toEqual({ words: '1 picture', one: true })
    expect(takenOut('<img src="a"><img src="b">')).toEqual({ words: '2 pictures', one: false })
    expect(takenOut('<p style="color:red">One</p>')?.words).toBe('styles (colours, sizes, places)')
    expect(takenOut('<a href="/pages/sizes">Sizes</a>')?.words).toBe('1 link that is not a full web address')
    expect(takenOut('<h2>One</h2><hr><h2>Two</h2>')?.words).toBe('other marks (h2, hr)')
    expect(takenOut('<style>p{}</style><table></table><video></video>')?.words).toBe('1 table, 1 video or frame and styles (colours, sizes, places)')
  })

  it('the frame keeps the design', () => {
    expect(framedHtml('<p style="color:red">1</p>')).toContain('<body><p style="color:red">1</p></body>')
  })

  it('a new tab goes to a web address only', () => {
    expect(webAddress(' https://track.test/1 ')).toBe('https://track.test/1')
    for (const address of [null, '', 'track.test/1', 'other:1', 'https://', 'file:///1']) expect(webAddress(address)).toBeNull()
  })
})

describe('no page puts stored text into itself', () => {
  /** Each with the reason why it is safe. A new place: clean it with `cleanHtml`, or show it in `<iframe sandbox="" srcDoc>`. */
  const KNOWN: Record<string, string> = {
    'apps/web/src/app/products/[id]/edit/_studio/drawer/fields/HtmlField.tsx: if (el.innerHTML !== clean) el.innerHTML = clean': 'cleaned one line above',
    'apps/web/src/app/_outside/OutsideFrame.tsx: return { ref, script: fromServer ? <script dangerouslySetInnerHTML={{ __html: FIRST_PAINT }} /> : null }': 'a fixed text of this file',
    'apps/web/src/app/fulfillment/inbound/_window/ShipmentWindow.tsx: w.document.write(receivingSheetHtml(data, head))': 'every value goes through esc(), windowModel.vitest.test.ts',
  }
  const WRITES = /dangerouslySetInnerHTML\s*[=:]|\.(?:inner|outer)HTML\s*\+?=(?!=)|insertAdjacentHTML|document\.write|createContextualFragment|setHTMLUnsafe|srcDoc=/

  it('every place is cleaned, framed or a text of our own', () => {
    const root = join(__dirname, '../../../..')
    const found: string[] = []
    const read = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) read(path)
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          for (const line of readFileSync(path, 'utf8').split('\n')) {
            const code = line.trim()
            if (!WRITES.test(code) || /^(\*|\/\/|\/\*)/.test(code) || /<iframe [^>]*sandbox=""[^>]*srcDoc=/.test(code)) continue
            found.push(`${relative(root, path).split('\\').join('/')}: ${code}`)
          }
        }
      }
    }
    read(join(root, 'apps/web/src'))
    read(join(root, 'packages/ui/src'))
    expect(found.filter((place) => !(place in KNOWN))).toEqual([])
    expect(Object.keys(KNOWN).filter((place) => !found.includes(place))).toEqual([])
  })
})
