import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ToastProvider } from '@nexus/ui/components'
import { ActLine, type ActLineProps } from './ActLine'

const drawn = (line: ActLineProps, ...under: ReactNode[]) => renderToStaticMarkup(h(ToastProvider, null, h(ActLine, line, ...under)))
const gone = () => undefined

describe('what an act did', () => {
  it('done well: no line on the page, it is said at the foot', () => {
    expect(drawn({ tone: 'success', title: 'Saved.', onSaid: gone })).not.toContain('Saved.')
  })
  it('with nothing to show under it, it is no line that stays', () => {
    expect(drawn({ tone: 'success', title: 'Saved.', onSaid: gone }, false, null)).not.toContain('Saved.')
  })
  it('a refusal, and what is to open or to take back, stays a line', () => {
    expect(drawn({ tone: 'danger', title: 'It did not go.', onSaid: gone })).toContain('It did not go.')
    expect(drawn({ tone: 'success', title: 'Drafted.' })).toContain('Drafted.')
    expect(drawn({ tone: 'success', title: 'Drafted:', onSaid: gone }, h('a', { href: '/order' }, 'PO-1'))).toContain('PO-1')
  })
  it('the same words said again after another press are a new line, and come into sight again', () => {
    // Drawn on the server no effect runs: the part's own source is read.
    expect(readFileSync(new URL('./ActLine.tsx', import.meta.url), 'utf8')).toContain('[foot, title, said]')
    const areas = join(__dirname, '..', '..', 'areas')
    const lines = (readdirSync(areas, { recursive: true }) as string[])
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) => [...readFileSync(join(areas, file), 'utf8').matchAll(/<ActLine\s+(\w+)/g)].map((use) => `${file}: ${use[1]}`))
    expect(lines.length).toBeGreaterThan(40)
    expect(lines.filter((use) => !use.endsWith(': said'))).toEqual([])
  })
})
