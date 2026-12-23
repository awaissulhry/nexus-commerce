import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SubmitButton } from './SubmitButton'

/**
 * Forms send with post. A form that the browser sends by itself (a press before the page is awake) puts its fields into the address when it has no
 * method. So every form of a page that opens before a sign-in, and every form in a file with a password or a code, names the method.
 */
const SRC = resolve(__dirname, '../..')
/** A field nobody else may read, as it is drawn. */
const SECRET = /type="password"|<(?:PasswordInput|DsPasswordInput|CodeInput|PinInput)\b|autoComplete="[^"]*(?:password|one-time-code)|name="(?:password|pin|token|secret|otp|code)"/
/** Pages that open without a sign-in: the server draws them first, on any network. */
const OPEN_PAGES = ['app/(auth)/', 'links/', 'portal/signin/']

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [join(dir, entry.name)] : []))

/** The opening tags of a JSX element, each with its line: up to the `>` that is not inside braces or a string. */
export function openingTags(source: string, name: string): { readonly line: number; readonly tag: string }[] {
  const found: { line: number; tag: string }[] = []
  for (const match of source.matchAll(new RegExp(`<${name}(?=[\\s>/])`, 'g'))) {
    let depth = 0
    let quote = ''
    let end = match.index
    for (; end < source.length; end++) {
      const letter = source[end]!
      if (quote) {
        if (letter === quote) quote = ''
      } else if (letter === '"' || letter === "'" || letter === '`') quote = letter
      else if (letter === '{') depth++
      else if (letter === '}') depth--
      else if (letter === '>' && depth === 0) break
    }
    found.push({ line: source.slice(0, match.index).split('\n').length, tag: source.slice(match.index, end + 1) })
  }
  return found
}

const all = files(SRC).map((file) => ({ at: relative(SRC, file).split('\\').join('/'), source: readFileSync(file, 'utf8') }))
/** An exported part that holds such a field itself: a form that uses it holds the field too. */
const parts = all
  .filter(({ source }) => !/<form[\s>]/.test(source))
  .flatMap(({ source }) => source.split(/^export /m).slice(1))
  .filter((part) => SECRET.test(part))
  .flatMap((part) => /^(?:function|const) ([A-Z]\w+)/.exec(part)?.[1] ?? [])
const usesPart = (source: string) => parts.some((part) => new RegExp(`<${part}[\\s/>]`).test(source))
const mustPost = all.filter(({ at, source }) => /<form[\s>]/.test(source) && (SECRET.test(source) || usesPart(source) || OPEN_PAGES.some((page) => at.startsWith(page))))

describe('forms send with post', () => {
  it('every form with a password or a code, and every form of a page that opens without a sign-in, names the method', () => {
    const forms = mustPost.flatMap(({ at, source }) => openingTags(source, 'form').map((form) => ({ at: `${at}:${form.line}`, tag: form.tag })))
    expect(forms.length).toBeGreaterThanOrEqual(24)
    expect(forms.filter(({ tag }) => !/\smethod="post"/.test(tag)).map(({ at }) => at)).toEqual([])
  })

  it('the pages that open without a sign-in send with the button that waits until the page is awake', () => {
    const open = all.filter(({ at }) => OPEN_PAGES.some((page) => at.startsWith(page)))
    const plain = open.flatMap(({ at, source }) => openingTags(source, 'Button').filter(({ tag }) => /\stype="submit"/.test(tag)).map(({ line }) => `${at}:${line}`))
    expect(plain).toEqual([])
    expect(open.filter(({ source }) => source.includes('<SubmitButton')).length).toBeGreaterThanOrEqual(9)
  })

  it('the button as the server draws it can not be pressed; one that is held keeps its reason', () => {
    expect(renderToStaticMarkup(createElement(SubmitButton, null, 'Sign in'))).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/)
    expect(renderToStaticMarkup(createElement(SubmitButton, { heldReason: 'Wait a minute' }, 'Sign in'))).toContain('aria-description="Wait a minute"')
  })

  it('reads an opening tag to its end, past an arrow inside it', () => {
    expect(openingTags('<form\n onSubmit={(event) => { go(event) }} method="post">\n<b>', 'form')).toEqual([{ line: 1, tag: '<form\n onSubmit={(event) => { go(event) }} method="post">' }])
    expect(openingTags('<forma> a\n<form>', 'form')).toEqual([{ line: 2, tag: '<form>' }])
  })
})
