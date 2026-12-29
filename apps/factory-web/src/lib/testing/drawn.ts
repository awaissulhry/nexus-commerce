import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'

/**
 * A page of a customer drawn in a test (links/our-numbers.vitest.test.ts says why): it throws where the page holds a number of our own series, so every
 * case that a test draws is looked at, whatever the test itself is about.
 */
export function drawn(page: ReactNode): string {
  const html = renderToStaticMarkup(page)
  const ours = ourSeriesIn(html)
  if (ours) throw new Error(`A customer's page holds our own number ${ours}: name it as they count it.`)
  return html
}
