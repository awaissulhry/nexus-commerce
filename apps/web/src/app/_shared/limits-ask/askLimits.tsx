'use client'

/**
 * "Write it all the same?" for a price under a floor (or over a ceiling) that was typed in other money: the price door asks, a person
 * answers once. It opens from a save function, not from a component, so it brings its own root; the window is the usual Modal.
 */
import { createRoot } from 'react-dom/client'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { asksInWords, collectAsks } from './collect'

function show(asks: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const root = createRoot(document.createElement('div'))
    const answer = (yes: boolean) => { root.render(null); setTimeout(() => root.unmount(), 0); resolve(yes) }
    const { title, lines, more, yes } = asksInWords(asks)
    root.render(
      <Modal open onClose={() => answer(false)} size="sm" title={title}
        footer={<><Button onClick={() => answer(false)}>Leave the old price</Button><Button variant="primary" onClick={() => answer(true)}>{yes}</Button></>}>
        {lines.map((line) => <p key={line}>{line}</p>)}
        {more > 0 && <p>And {more} more.</p>}
      </Modal>,
    )
  })
}

/** true = write it. Asked together with the other prices of the same press. */
export const askLimits = collectAsks(show)
