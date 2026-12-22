import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The mark of the keyboard. `--nds-focus-ring` is a SHADOW ("0 0 0 2px …"), for `box-shadow` only. Written into an `outline`, the browser
 * throws the whole line away, and its own mark with it: a person who works with the keyboard sees nothing. An outline is
 * `2px solid var(--nds-primary)`.
 */
const SRC = path.resolve(__dirname, '..')
const styles = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'))
const outlinesOfAShadow = (css: string): string[] => css.replace(/\/\*[\s\S]*?\*\//g, '').match(/outline(?:-color)?\s*:[^;}]*var\(\s*--nds-focus-ring\b[^;}]*/g) ?? []

describe('the mark of the keyboard', () => {
  it('reads the style files of the app', () => {
    expect(styles.length).toBeGreaterThan(100)
  })

  it('knows a shadow in an outline, and leaves a shadow in a box-shadow', () => {
    expect(outlinesOfAShadow('a:focus-visible { outline: 2px solid var(--nds-focus-ring); }')).toHaveLength(1)
    expect(outlinesOfAShadow('a:focus-visible { outline: var(--nds-focus-ring, none) }')).toHaveLength(1)
    expect(outlinesOfAShadow('a:focus-visible { outline: none; box-shadow: var(--nds-focus-ring); }')).toHaveLength(0)
  })

  it('no outline is made of a shadow', () => {
    const wrong = styles.flatMap((file) => outlinesOfAShadow(readFileSync(path.join(SRC, file), 'utf8')).map((line) => `${file}: ${line}`))
    expect(wrong).toEqual([])
  })
})
