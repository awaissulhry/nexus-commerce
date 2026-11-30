import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../record-thread/parts/testing'
import { RecordPicture } from './view/RecordPicture'

/**
 * owr-b-21 (research owr-b-print § 4 item 8; shared-asks 2026-11-30 17:11 to S2) — the picture button's own name and tooltip, OFF by
 * default: a host whose button opens "The picture of the order" passes the design's words (prototype oplus.js:57: aria-label "The
 * picture of the order: change it", title "Change the picture of the order"); every other picture stays byte-equal.
 */
const PICTURE = { styleId: 's1', styleCode: 'STY-01', styleName: 'Demo jacket', fileId: null, small: false }
const draw = (over: { label?: string; title?: string; onOpen?: () => void } = {}): string =>
  render(createElement(RecordPicture, { source: 'order', recordId: 'so-1', number: 'SO-2026-0142', size: 'line', picture: PICTURE, onOpen: () => undefined, ...over }))

describe('owr-b-21 — the record picture button: an optional label and title', () => {
  it('absent: today\'s name and tooltip ("Show the picture of … large · style"), byte for byte', () => {
    const html = draw()
    expect(html).toContain('aria-label="Show the picture of SO-2026-0142 large · STY-01 Demo jacket"')
    expect(html).toContain('title="Show the picture of SO-2026-0142 large · STY-01 Demo jacket"')
    expect(draw({})).toBe(html)
  })

  it('given: the host\'s words name the button and its tooltip (the design\'s order band picture)', () => {
    const html = draw({ label: 'The picture of the order: change it', title: 'Change the picture of the order' })
    expect(html).toContain('aria-label="The picture of the order: change it"')
    expect(html).toContain('title="Change the picture of the order"')
    expect(html).not.toContain('Show the picture of')
  })

  it('a picture that is not a button (no onOpen) reads neither: its image words stay', () => {
    const html = render(createElement(RecordPicture, { source: 'order', recordId: 'so-1', number: 'SO-2026-0142', size: 'line', picture: PICTURE, label: 'The picture of the order: change it', title: 'Change the picture of the order' }))
    expect(html).toContain('role="img"')
    expect(html).not.toContain('The picture of the order: change it')
    expect(html).not.toContain('Change the picture of the order')
  })
})
