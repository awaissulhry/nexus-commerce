import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = join(__dirname, '..')
const base = readFileSync(join(src, 'shell/base.css'), 'utf8')
const rule = /:is\(([^)]*)\):has\(> \.nds-btn \+ \.nds-menu-wrap:last-child/.exec(base)

describe('the three dots of a page on a phone', () => {
  it('stand beside the button before them, which takes the row', () => {
    expect(rule).not.toBeNull()
    expect(base.slice(rule!.index).split('}')[0]).toContain('flex: 1 1 calc(100% - 64px)')
  })
  it('every row it names is still drawn somewhere', () => {
    const drawn = readdirSync(join(src, 'areas'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx'))
      .map((file) => readFileSync(join(src, 'areas', file), 'utf8'))
      .join('\n')
    const names = rule![1]!.split(',').map((name) => name.trim().slice(1))
    expect(names.filter((name) => !new RegExp(`\\b${name}\\b`).test(drawn))).toEqual([])
    expect(names.length).toBeGreaterThan(6)
  })
})
