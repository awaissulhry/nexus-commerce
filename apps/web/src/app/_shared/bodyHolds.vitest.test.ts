/** The shell's light pin reaches what opens at <body> through an attribute the app's shell keeps true (2026-12-24). */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BODY_HOLDS } from '@/design-system/lib'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the light pin on the body', () => {
  const css = read('./shared-shell.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const pin = `body[${BODY_HOLDS['.h10-shell']}]`
  it('both token blocks of the shell name the body beside the shell itself', () => {
    expect(css).toMatch(new RegExp(`${pin.replace(/[[\]]/g, '\\$&')},\\s*\\.h10-shell,`))
    expect(css).toContain(`.dark ${pin} {`)
  })
  it('AppShell, which every route has, keeps the attribute true', () => {
    expect(read('../../components/layout/AppShell.tsx')).toMatch(/\}\) \{\n[^\n]*\n {2}useBodyHolds\(\)/)
  })
  it('nothing in the shared shell hangs a `:has()` on the page itself', () => {
    expect(css).not.toMatch(/(:root|html|body):has\(/)
  })
})
