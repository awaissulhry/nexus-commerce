import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('a question the app wrote itself, on a record’s conversation', () => {
  it('the list of what waits for a partner’s yes says it in the reader’s language (approvals-out/own-questions)', () => {
    // The head is drawn by its container alone: its own source is read.
    const source = readFileSync(new URL('./DockedOfficeThread.tsx', import.meta.url), 'utf8')
    // Words that this person may not read come as null: then the question's kind is said.
    expect(source).toContain("label: (request.question ? questionIn(request.question, locale) : '') ||")
    expect(source).not.toContain('inLanguage(request.question')
  })
})
