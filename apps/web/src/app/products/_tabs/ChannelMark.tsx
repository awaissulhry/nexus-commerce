/** "Amazon IT" as one small chip, in the colour of the channel (the same as in Messages and Orders). */
import { CHANNEL_NAME, marketWord } from './places'
import s from './channelMark.module.css'

export function ChannelMark({ channel, market }: { channel: string; market?: string }) {
  const place = market ? marketWord(market) : ''
  return <span className={s.mark} data-channel={channel}>{CHANNEL_NAME[channel] ?? channel}{place && <span className={s.market}>{place}</span>}</span>
}
