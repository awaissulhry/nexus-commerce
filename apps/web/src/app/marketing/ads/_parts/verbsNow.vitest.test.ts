/** A button of a row does what the page says when it is pressed, not when it was drawn. */
import { expect, it } from 'vitest'
import type { RowVerb } from '@/design-system/grid'
import { menuNow, verbsNow } from './verbsNow'

interface Row { id: string }
const row = { id: 'a' }
it('🔴 a number typed after the button was drawn is the one that is sent', () => {
  let text = '0.86'; const sent: string[] = [], of = () => (_: Row): RowVerb<Row>[] => { const now = text; return [{ label: 'Yes', onClick: () => sent.push(now) }, { label: 'No', onClick: () => sent.push(`no ${now}`) }] }
  let page = of(); const drawn = verbsNow<Row>(() => page, row)
  text = '0.33'; page = of()
  drawn[0]!.onClick!(row); drawn[1]!.onClick!(row); expect(sent).toEqual(['0.33', 'no 0.33'])
})
it('🔴 a button that is gone, or held by now, does nothing', () => {
  const sent: string[] = []; let page = (_: Row): RowVerb<Row>[] => [{ label: 'Yes', onClick: () => sent.push('yes') }]; const [yes] = verbsNow<Row>(() => page, row)
  page = () => [{ label: 'Yes', onClick: () => sent.push('held'), disabled: () => 'Not a number' }]; yes!.onClick!(row)
  page = () => [{ label: 'Stop', onClick: () => sent.push('stop') }]; yes!.onClick!(row)
  expect(sent).toEqual([])
})
it('a link stays a link, and a list without buttons has none', () => { const link: RowVerb<Row> = { label: 'Open', href: () => '/x' }; expect(verbsNow<Row>(() => () => [link], row)).toEqual([link]); expect(verbsNow<Row>(() => undefined, row)).toEqual([]) })
it('the ⋯ of a row the same', () => {
  const did: string[] = []; let page = (_: Row) => [{ id: 'q', label: 'Quiet', onSelect: () => { did.push('old') } }, { id: 's', separator: true as const }]
  const drawn = menuNow<Row>(() => page as never, row); page = () => [{ id: 'q', label: 'Quiet', onSelect: () => { did.push('now') } }, { id: 's', separator: true as const }]
  drawn[0]!.onSelect!(); expect([did, drawn[1]]).toEqual([['now'], { id: 's', separator: true }])
})
