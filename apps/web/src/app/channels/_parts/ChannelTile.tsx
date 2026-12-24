/** The two letters of a channel in a small tile, with the colour that the account has here. Never a brand logo. */
import { channelShort, channelTone } from '../_lib/words'
import s from './channelTile.module.css'

export function ChannelTile({ channel, color, size = 'md' }: { channel: string | null; color?: string | null; size?: 'sm' | 'md' }) {
  return <span className={s.mark} data-tone={channelTone(channel)} data-size={size} style={color ? ({ '--mark': color } as React.CSSProperties) : undefined} aria-hidden>{channelShort(channel)}</span>
}
