/** What the Control room reads: the helpers of both shops every minute, and what Claude may do. Each part fails on its own. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AdsRoom } from '@nexus/shared/ads-room'
import type { WatchSummary } from '@nexus/shared/approval-queue'
import { getBackendUrl } from '@/lib/backend-url'
import { claudeApi } from '@/app/settings/ai/claude/claudeApi'
import type { ClaudeRules } from '@/app/settings/ai/claude/claudeWords'
import { useRead, type Read } from '../../dayparting/_data/api'

const EVERY = 60_000
/** `watch`: null = Claude is watched nowhere; undefined = it could not be read. */
export interface ClaudeRead { rules: ClaudeRules | null; watch: WatchSummary | null | undefined; error: string | null; again: () => Promise<void> }
export interface RoomRead { room: Read<AdsRoom>; claude: ClaudeRead; again: () => void }

export function useRoom(): RoomRead {
  const room = useRead<AdsRoom>('room/helpers', { every: EVERY }), [rules, setRules] = useState<ClaudeRules | null>(null), [watch, setWatch] = useState<WatchSummary | null | undefined>(undefined), [error, setError] = useState<string | null>(null)
  const readClaude = useCallback(async () => {
    try { setRules(await claudeApi.rules()); setError(null) } catch (e) { setError((e as Error).message) }
    try { const r = await fetch(`${getBackendUrl()}/api/claude/activity?limit=1`, { cache: 'no-store' }); setWatch(r.ok ? ((await r.json()) as { watch?: WatchSummary | null }).watch ?? null : undefined) } catch { setWatch(undefined) }
  }, [])
  useEffect(() => { void readClaude() }, [readClaude])
  const claude = useMemo(() => ({ rules, watch, error, again: readClaude }), [rules, watch, error, readClaude]), readRoom = room.again
  return { room, claude, again: useCallback(() => { void readRoom(); void readClaude() }, [readRoom, readClaude]) }
}
