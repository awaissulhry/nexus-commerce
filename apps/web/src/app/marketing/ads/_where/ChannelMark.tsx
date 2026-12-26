import { AmazonBadge, EbayBadge, GoogleBadge, MetaBadge } from '../_shell/BrandMarks'
import styles from './where.module.css'

const TILES = { amazon: AmazonBadge, ebay: EbayBadge, google: GoogleBadge, meta: MetaBadge } as const

/** A channel's tile beside its name. A channel without a drawing of its own gets its first letter, so a new one needs no code. */
export function ChannelMark({ channel, size = 15 }: { channel: string; size?: number }) {
  const Tile = TILES[channel.toLowerCase() as keyof typeof TILES]
  return Tile ? <Tile size={size} /> : <span className={styles.letter} style={{ width: size, height: size }} aria-hidden>{channel.charAt(0).toUpperCase()}</span>
}
