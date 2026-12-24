/** "Amazon IT" as one small chip: the channel's colour AND its word, the same on every Messages page. */
import { channelName } from '@nexus/shared/messages'
import s from './channelMark.module.css'

export function ChannelMark({ channel, market }: { channel: string; market?: string | null }) {
  return (
    <span className={s.mark} data-channel={channel}>
      {channelName(channel)}
      {market && <span className={s.market}>{market}</span>}
    </span>
  )
}
