'use client'

/**
 * "See what was not done". What changed since the look goes back to the list, with its new numbers and without its tick: it can never be
 * sent from here. What somebody or a shop refused for another reason may be tried again, with the very number that stands here. And
 * where no answer came, nobody knows if it went: the list says it first.
 */
import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { nameWords, nextWords, stepWords, whereWords } from './ask'
import { mayTryAgain, type Told } from './send'

export interface Left { ask: AdsTodayAsk; told: Told; /** The number the person wrote themselves. */ own: number | null }
export function NotDone({ lines, went, onAgain, onLook }: { lines: readonly Left[]; /** How many of the same press are done. */ went: number; /** Null: a "no" or a "quiet" is said again in the list. */ onAgain: ((asks: AdsTodayAsk[]) => void) | null; /** Back to the list, read anew. */ onLook: () => void }) {
  const moved = lines.filter((l) => l.told.fresh || l.told.read), again = onAgain ? lines.filter((l) => mayTryAgain(l.told)) : [], rest = lines.filter((l) => !moved.includes(l) && !again.includes(l))
  const part = (title: string, say: ReactNode, all: readonly Left[], line: (l: Left) => { under: string; value?: ReactNode; sub?: string }) => all.length > 0 && (
    <div><h4 className="ads-h">{title}: {all.length}</h4>{say && <p className="ads-sub ads-t-words">{say}</p>}
      <ul className="ads-t-short words">{all.map((l) => { const { under, value, sub } = line(l); return <li key={l.ask.id}><span className="nm"><b>{nameWords(l.ask)}</b><em>{whereWords(l.ask)}. {under}</em></span>{value && <span className="vl"><b>{value}</b>{sub && <em>{sub}</em>}</span>}</li> })}</ul></div>
  )
  const step = (a: AdsTodayAsk, own: number | null) => { const s = stepWords(a, own); return s ? <>{s.now} <ArrowRight size={12} aria-label="to" /> {s.next}</> : undefined }
  return (
    <Modal open onClose={onLook} size="lg" title={`${went} ${went === 1 ? 'is' : 'are'} done, ${lines.length} could not be done`} subtitle={`${went ? 'The others are on their way. ' : ''}${lines.length === 1 ? 'This one stays' : `These ${lines.length} stay`} in your list.`}
      footer={<>{again.length > 0 && <Button variant={moved.length || rest.length ? 'secondary' : 'primary'} onClick={() => onAgain!(again.map((l) => l.ask))}>{again.length === 1 ? 'Try it again' : `Try the ${again.length} again`}</Button>}<span className="ads-grow" /><Button variant={moved.length || rest.length || !again.length ? 'primary' : 'secondary'} onClick={onLook}>{moved.length || rest.length ? 'Look again' : 'Close'}</Button></>}>
      <div className="ads-col ads-gap">
        {part('Changed since you looked', 'Nothing was sent. They stand in the list with these new numbers and without a tick: look at them there, and say yes again.', moved, (l) => {
          const f = l.told.fresh, saw = l.told.seen && stepWords(l.told.seen, null)
          return { under: `${f ? 'It is another number now' : 'It asks for something else now'}${l.own !== null ? `. Your ${nextWords(l.ask, l.own)} still stands in its field` : ''}`, value: f && step(f, null), sub: f && saw ? `You saw ${saw.now} → ${saw.next}` : undefined }
        })}
        {part('Not done', 'You can try them again. What stands here is what is sent.', again, (l) => ({ under: l.told.words, value: step(l.ask, l.own), sub: l.own !== null ? 'Your number' : undefined }))}
        {part(onAgain ? 'No clear answer' : 'Not done', onAgain && 'It may have gone. Look in the list first.', rest, (l) => ({ under: l.told.words }))}
      </div>
    </Modal>
  )
}
