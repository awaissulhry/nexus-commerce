import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** What stands before the web keeps an idle connection for 90 seconds (cloudflared, `defaultKeepAliveTimeout`; infra/factory/server/cloudflared.example.yml sets no other). */
const TUNNEL_KEEPS_MS = 90_000

describe('the web program on the server', () => {
  it('keeps an idle connection longer than the tunnel before it: whoever closes first must be the one who sends', () => {
    const start = readFileSync(new URL('../../../Dockerfile', import.meta.url), 'utf8').split('\n').filter((line) => line.startsWith('CMD ')).at(-1)!
    const words = JSON.parse(start.slice('CMD '.length)) as string[]
    expect(words).toContain('start')
    expect(Number(words[words.indexOf('--keepAliveTimeout') + 1])).toBeGreaterThan(TUNNEL_KEEPS_MS)
    expect(readFileSync(new URL('../../../../../infra/factory/server/cloudflared.example.yml', import.meta.url), 'utf8')).not.toContain('keepAliveTimeout')
  })
})
