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
})
