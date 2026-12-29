import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * A mail's own words (EmailOutbound.textWithSums) name sums its message in the conversation leaves out, for whoever reads that. So the column is
 * read where the mail is sent, and nowhere else: no list, no page, no search, no export.
 */
const SRC = fileURLToPath(new URL('../../', import.meta.url))
const FILES = (readdirSync(SRC, { recursive: true }) as string[]).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts')).map((file) => ({ file, text: readFileSync(`${SRC}${file}`, 'utf8') }))

/** Who writes it, sends it, sends it again, asks whether the same words went already (it answers yes or no, never the words), and leaves its figures out of an answer that quotes it. */
const THE_SENDING = ['modules/receivables/notices/customer.ts', 'platform/email-in/sort.ts', 'platform/email-out/delivery/again.ts', 'platform/email-out/mailbox/still-true.ts', 'platform/email-out/outbound.ts']

/** The arguments of a call, from its opening bracket to the one that closes it. */
function argumentsAt(text: string, open: number): string {
  let depth = 0
  for (let at = open; at < text.length; at++) {
    if (text[at] === '(') depth++
    else if (text[at] === ')' && --depth === 0) return text.slice(open, at + 1)
  }
  return text.slice(open)
}

describe('what a mail says and its conversation does not', () => {
  it('is named by the sending alone', () => {
    expect(FILES.length).toBeGreaterThan(1000)
    expect(FILES.filter(({ text }) => text.includes('textWithSums')).map(({ file }) => file).sort()).toEqual(THE_SENDING)
  })

  it('comes along with no other read of a mail: each says which columns it wants', () => {
    const calls = FILES.flatMap(({ file, text }) => [...text.matchAll(/\bemailOutbound\s*\.\s*(find\w+|create|createManyAndReturn|update|updateManyAndReturn|upsert|delete)\s*\(/g)].map((match) => ({ file, line: text.slice(0, match.index).split('\n').length, call: argumentsAt(text, match.index + match[0].length - 1) })))
    expect(calls.length).toBeGreaterThan(30)
    expect(calls.filter(({ call }) => !/\bselect\b/.test(call)).map(({ file, line }) => `${file}:${line}`)).toEqual([])
    // Nor by its relations, nor by hand-written SQL that takes the whole row.
    expect(FILES.filter(({ text }) => /\b(emailOutbounds?|outboundMails?|mails)\s*:\s*true\b/.test(text)).map(({ file }) => file)).toEqual([])
    expect(FILES.filter(({ text }) => /SELECT\s+(\w+\.)?\*[^`]*"EmailOutbound"|to_jsonb\([^`]*"EmailOutbound"/i.test(text)).map(({ file }) => file)).toEqual([])
  })
})
