import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { heldAfter, heldFor } from './use-state-of'

describe('a tick or a reason belongs to the thing it was given for', () => {
  it('another thing starts anew, in the same drawing; the same thing keeps what was typed', () => {
    const typed = { of: ['a', true], value: 'made-up reason' }
    expect(heldFor(typed, ['a', true], '')).toBe(typed)
    expect(heldFor(typed, ['b', true], '')).toEqual({ of: ['b', true], value: '' })
    expect(heldFor(typed, ['a'], '')).toEqual({ of: ['a'], value: '' })
  })

  it('a change is kept for its own thing only: a late one for the thing before is dropped', () => {
    const now = { of: ['b'], value: 1 }
    expect(heldAfter(now, ['b'], (value) => value + 1)).toEqual({ of: ['b'], value: 2 })
    expect(heldAfter(now, ['a'], 9)).toBe(now)
  })

  it('no window empties its text after it is drawn: the next one would show it for a moment', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
    // An effect that does nothing but empty what somebody typed, when the window opens or its thing changes.
    const empties = (body: string): boolean => {
      const lines = body.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('//'))
      return lines.some((line) => /^(if \(open\) )?set\w+\(''\)/.test(line)) && lines.every((line) => /^((if \(open\) )?set\w+\(.*\)( \/\/.*)?|if \(!open\) return)$/.test(line))
    }
    const late = files.filter((file) => [...readFileSync(join(root, file), 'utf8').matchAll(/useEffect\(\(\) => (?:\{([^{}]*)\}|(set\w+\(''\))), \[/g)].some((found) => empties(found[1] ?? found[2] ?? '')))
    expect(late).toEqual([])
    expect(empties("\n    if (!open) return\n    setStep(null)\n    setReason('')\n  ")).toBe(true)
    expect(empties("\n    if (!wrongCode) return\n    setCode('')\n  ")).toBe(false)
  })
})
