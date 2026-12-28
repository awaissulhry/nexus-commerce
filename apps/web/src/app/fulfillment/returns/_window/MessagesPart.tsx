'use client'

/** The chat with this buyer: the one of Messages and of the order window, the same words and the same write box; above it our ready texts for a return. */
import { MessageSquare } from 'lucide-react'
import { TEXT_KINDS, type ReturnTextKind, type ReturnWindow, type RuleText } from '@nexus/shared/returns'
import { EmptyState, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { copyWords } from '../../../messages/_lib/clipboard'
import { MessagesTab } from '../../../orders/_window/MessagesTab'
import { useOrder } from '../../../orders/_window/useOrder'
import { usePress, WAIT } from '../_asks/ask'
import { DESK, read } from '../_lib/api'
import { fillText, languageOf } from '../_lib/readyText'
import { useTold } from '../_lib/useTold'
import { Reading } from '../_parts/parts'
import s from './returnWindow.module.css'

const READY: readonly ReturnTextKind[] = ['yes', 'label', 'here', 'paid', 'no']
export function MessagesPart({ data }: { data: ReturnWindow }) {
  const { row } = data
  if (!row.order) return <EmptyState icon={<MessageSquare size={22} />} title="No chat yet" description="First find the order of this parcel: then you know who the buyer is." />
  return <div className={s.col}><ReadyTexts data={data} /><Chat orderId={row.order.id} /></div>
}
/** The texts of Rules, filled for this return and copied: a person pastes, reads and sends. */
function ReadyTexts({ data }: { data: ReturnWindow }) {
  const told = useTold()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const copy = (kind: ReturnTextKind) => run(async () => {
    const answer = await read<RuleText>(`${DESK}/rules/texts/${kind}`)
    if (!answer.data) { told.fail(answer.error); return }
    const language = answer.data.languages.find((one) => one.id === languageOf(data.row.country)) ?? answer.data.languages.find((one) => one.id === 'en')!
    if (await copyWords(fillText(language.text, data.row, data.label?.url ?? null))) told.done(`“${TEXT_KINDS[kind].name}” in ${language.name} is copied. Paste it into the chat.`)
    else told.fail('Your browser did not copy it. Open the text in Rules and copy it by hand.')
  })
  return <div className={s.acts} role="group" aria-label="Ready texts for a return"><span className={s.note}>Ready texts:</span>{READY.map((kind) => <Button key={kind} size={narrow ? 'md' : 'xs'} touch={narrow} heldReason={busy ? WAIT : null} onClick={() => void copy(kind)}>{TEXT_KINDS[kind].name}</Button>)}</div>
}
function Chat({ orderId }: { orderId: string }) {
  const { data: order, error, refresh } = useOrder(orderId)
  if (order) return <MessagesTab order={order} hint={null} />
  return error ? <EmptyState title="The chat could not be read" description={error} action={<Button onClick={() => void refresh()}>Try again</Button>} /> : <Reading error={null} again={() => {}} />
}
