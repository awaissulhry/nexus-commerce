/**
 * MCP.7 — a change Claude asks for always waits for a person (D1 = A), whatever the tool's policy
 * says: runToolForClaude tightens the gate for every tool that is not read-only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

const gate = vi.hoisted(() => ({ runOrQueueTool: vi.fn() }))
vi.mock('../agents/approval-gate.service.js', () => gate)
vi.mock('../../db.js', () => ({
  default: {
    agentRun: {
      create: vi.fn(async () => ({ id: 'run-1' })),
      update: vi.fn(async () => ({})),
    },
  },
}))
vi.mock('../../lib/workspace-context.js', () => ({ withWorkspace: (_ctx: unknown, work: () => unknown) => work() }))
vi.mock('../ai/providers/index.js', () => ({ isAiKillSwitchOn: () => false }))
vi.mock('../oauth/oauth-config.js', () => ({ oauthIssuer: () => 'https://web.example.test' }))

import { runToolForClaude } from './mcp-tool-call.js'
import type { McpPrincipal } from './mcp-auth.js'
import type { AgentTool } from '../agents/tool-types.js'
import { getTool } from '../agents/tool-registry.js'

const principal = {
  kind: 'user',
  userId: 'user-1',
  label: 'Example Person',
  permissions: { isOwner: false, permissions: new Set<string>() },
  workspace: { workspaceId: 'business-1' },
  business: { id: 'business-1', name: 'Xavia Racing' },
  via: 'claude',
  oauthGrantId: 'grant-1',
} as unknown as McpPrincipal

const tool = (readOnly: boolean) => ({ name: readOnly ? 'a-read' : 'a-change', readOnly }) as AgentTool

describe('MCP.7 — the gate Claude goes through', () => {
  beforeEach(() => {
    gate.runOrQueueTool.mockReset()
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-1' })
  })

  // C5 — always stored as a request; whether a person or the business's rule decides it is the rule's (claude-trust).
  it('a change is always sent to approval', async () => {
    await runToolForClaude(principal, tool(false), { productId: 'p-1', business: 'Xavia Racing' })
    expect(gate.runOrQueueTool).toHaveBeenCalledWith('a-change', { productId: 'p-1' }, principal, 'run-1', { forceAsk: true, rule: expect.objectContaining({ refusal: expect.any(Function), decide: expect.any(Function) }) })
  })

  it('a read is not', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'executed', data: [] })
    await runToolForClaude(principal, tool(true), {})
    expect(gate.runOrQueueTool).toHaveBeenCalledWith('a-read', {}, principal, 'run-1', { forceAsk: false, rule: expect.objectContaining({ refusal: expect.any(Function) }) })
  })
})

const db = vi.mocked((await import('../../db.js')).default, true) as unknown as {
  agentRun: { create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> }
}
const answerOf = (result: { content: Array<{ type: string; text?: string }> }) =>
  JSON.parse(result.content.map((block) => block.text ?? '').join(''))
const XAVIA = { id: 'business-1', name: 'Xavia Racing' }

describe('C3 — every result says which business it came from', () => {
  beforeEach(() => gate.runOrQueueTool.mockReset())

  it('a read: its own fields, with the business first', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'executed', data: { products: [{ sku: 'TEST-SKU-1' }] } })
    const result = await runToolForClaude(principal, tool(true), {})
    expect(result.isError).toBeFalsy()
    const answer = answerOf(result)
    expect(answer).toEqual({ business: XAVIA, products: [{ sku: 'TEST-SKU-1' }] })
    expect(Object.keys(answer)[0]).toBe('business')
  })

  it('a list or a bare value comes back under data', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'executed', data: [1, 2] })
    expect(answerOf(await runToolForClaude(principal, tool(true), {}))).toEqual({ business: XAVIA, data: [1, 2] })
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'executed', data: null })
    expect(answerOf(await runToolForClaude(principal, tool(true), {}))).toEqual({ business: XAVIA, data: null })
  })

  it('the stamp is the token’s business, whatever a tool’s own output says', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'executed', data: { business: 'something else', n: 1 } })
    expect(answerOf(await runToolForClaude(principal, tool(true), {}))).toEqual({ business: XAVIA, n: 1 })
  })

  it('a queued change, and a refusal, carry it too', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-1', preview: { a: 1 } })
    const queued = answerOf(await runToolForClaude(principal, tool(false), { business: 'Xavia Racing' }))
    expect(queued).toMatchObject({ business: XAVIA, status: 'waiting_for_approval', approvalId: 'approval-1', preview: { a: 1 } })
    gate.runOrQueueTool.mockResolvedValue({ ok: false, mode: 'error', error: 'Product not found' })
    const refused = await runToolForClaude(principal, tool(true), {})
    expect(refused.isError).toBe(true)
    expect(answerOf(refused)).toEqual({ business: XAVIA, error: 'Product not found' })
  })
})

describe('C3 — a change names its business: a check, never a choice', () => {
  beforeEach(() => {
    gate.runOrQueueTool.mockReset()
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-1' })
    db.agentRun.create.mockClear()
    db.agentRun.update.mockClear()
  })

  it('a change that names no business is refused, and nothing is queued', async () => {
    const result = await runToolForClaude(principal, tool(false), { productId: 'p-1' })
    expect(result.isError).toBe(true)
    expect(answerOf(result)).toEqual({
      business: XAVIA,
      error: 'Name the business this change is for: business: "Xavia Racing" (this connection works in Xavia Racing). Nothing was queued.',
    })
    expect(gate.runOrQueueTool).not.toHaveBeenCalled()
  })

  it('a change that names another business is refused in so many words, and nothing is queued', async () => {
    const result = await runToolForClaude(principal, tool(false), { productId: 'p-1', business: 'Motovento' })
    expect(result.isError).toBe(true)
    expect(answerOf(result).error).toBe('This connection works in Xavia Racing; you named Motovento. Nothing was queued.')
    expect(gate.runOrQueueTool).not.toHaveBeenCalled()
    // The refusal is a run of its own, recorded as failed.
    expect(db.agentRun.update.mock.calls.at(-1)![0].data).toMatchObject({ status: 'failed', ok: false })
  })

  it('N1 — an argument the tool does not take is refused by name, with the one it likely meant; nothing is queued', async () => {
    const publish = { name: 'publish-listing', readOnly: false, input: z.object({ productId: z.string(), marketplace: z.string() }) } as unknown as AgentTool
    const result = await runToolForClaude(principal, publish, { productId: 'p-1', market: 'IT', business: 'Xavia Racing' })
    expect(result.isError).toBe(true)
    expect(answerOf(result).error).toBe('publish-listing does not take the argument market (did you mean marketplace?). It takes: productId, marketplace. Nothing was queued.')
    expect(gate.runOrQueueTool).not.toHaveBeenCalled()
    expect(db.agentRun.update.mock.calls.at(-1)![0].data).toMatchObject({ status: 'failed', ok: false })
  })

  it('the same name, in any case or spacing, passes; the tool never sees it, and the run records it apart', async () => {
    await runToolForClaude(principal, tool(false), { productId: 'p-1', business: '  xavia   RACING ' })
    expect(gate.runOrQueueTool).toHaveBeenCalledWith('a-change', { productId: 'p-1' }, principal, 'run-1', { forceAsk: true, rule: expect.objectContaining({ refusal: expect.any(Function), decide: expect.any(Function) }) })
    expect(db.agentRun.create.mock.calls.at(-1)![0].data.input).toEqual({
      tool: 'a-change',
      args: { productId: 'p-1' },
      business: '  xavia   RACING ',
    })
  })

  it('a read need not name the business; one that names another is refused too', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'executed', data: {} })
    await runToolForClaude(principal, tool(true), {})
    expect(gate.runOrQueueTool).toHaveBeenCalledTimes(1)
    const wrong = await runToolForClaude(principal, tool(true), { business: 'Motovento' })
    expect(wrong.isError).toBe(true)
    expect(gate.runOrQueueTool).toHaveBeenCalledTimes(1)
    await runToolForClaude(principal, tool(true), { business: 'Xavia Racing' })
    expect(gate.runOrQueueTool).toHaveBeenLastCalledWith('a-read', {}, principal, 'run-1', { forceAsk: false, rule: expect.objectContaining({ refusal: expect.any(Function) }) })
  })

  it('a business named by something other than a name is refused, never used', async () => {
    const result = await runToolForClaude(principal, tool(false), { business: { id: 'business-2' } })
    expect(result.isError).toBe(true)
    expect(gate.runOrQueueTool).not.toHaveBeenCalled()
  })
})

describe('N4 — what a single change does once it runs', () => {
  beforeEach(() => {
    gate.runOrQueueTool.mockReset()
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-1' })
  })
  const reaching = { name: 'set-stock', readOnly: false, openWorld: true, reversibility: 'partial', undo: { current: async () => null, request: () => ({ refusal: 'x' }) } } as unknown as AgentTool

  it('a queued change says whether it reaches beyond Nexus and how it can be put back', async () => {
    const result = await runToolForClaude(principal, reaching, { business: 'Xavia Racing' })
    expect(answerOf(result).consequences).toEqual({
      reaches: 'beyond Nexus: a marketplace, a buyer or a supplier (the preview says which)',
      reversibility: 'partial',
      undo: 'undo-change can ask to put it back (partly: the preview says what stays)',
    })
    const nexusOnly = { ...reaching, openWorld: false, reversibility: 'none', undo: undefined } as unknown as AgentTool
    expect(answerOf(await runToolForClaude(principal, nexusOnly, { business: 'Xavia Racing' })).consequences)
      .toEqual({ reaches: 'Nexus only', reversibility: 'none', undo: 'it cannot be undone' })
  })

  it('W4-12 — a request the tool reads as narrower than its kind says so (a playbook adopt: Nexus only, in full); others keep the kind', async () => {
    const perRequest = {
      ...reaching,
      name: 'apply-ads-playbook',
      input: z.object({ op: z.string() }),
      consequencesFor: (args: Record<string, unknown>) => (args.op === 'adopt' ? { openWorld: false, reversibility: 'full' } : null),
    } as unknown as AgentTool
    expect(answerOf(await runToolForClaude(principal, perRequest, { business: 'Xavia Racing', op: 'adopt' })).consequences)
      .toEqual({ reaches: 'Nexus only', reversibility: 'full', undo: 'undo-change can ask to put it back' })
    expect(answerOf(await runToolForClaude(principal, perRequest, { business: 'Xavia Racing', op: 'start' })).consequences)
      .toEqual({
        reaches: 'beyond Nexus: a marketplace, a buyer or a supplier (the preview says which)',
        reversibility: 'partial',
        undo: 'undo-change can ask to put it back (partly: the preview says what stays)',
      })
    // It can only narrow: a tool cannot claim a wider reach than its kind declares.
    const widening = { ...perRequest, openWorld: false, consequencesFor: () => ({ openWorld: true }) } as unknown as AgentTool
    expect(answerOf(await runToolForClaude(principal, widening, { business: 'Xavia Racing', op: 'adopt' })).consequences)
      .toMatchObject({ reaches: 'Nexus only' })
  })

  it('a plan and an undo request carry their own facts, not this block', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-2', plan: { steps: 2 } })
    expect(answerOf(await runToolForClaude(principal, reaching, { business: 'Xavia Racing' }))).not.toHaveProperty('consequences')
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-3', undoes: 'change-1' })
    expect(answerOf(await runToolForClaude(principal, reaching, { business: 'Xavia Racing' }))).not.toHaveProperty('consequences')
  })

  it('AA-W2-4 — watched: Claude reads what the rule would have done (a plan: how many steps), and may still confirm', async () => {
    const watch = { level: 'watch', wouldRun: false, check: 'limits', why: 'the price moves 14 %, more than the 10 % allowed without a person', checkedAt: '2026-10-06T00:00:00.000Z', changes: 1 }
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-5', rule: { by: 'person', level: 'watch', why: 'watching: it would not — …', confirm: { summary: 's', planHash: 'h' }, watch } })
    const single = answerOf(await runToolForClaude(principal, reaching, { business: principal.business.name }))
    expect(single).toMatchObject({ status: 'waiting_for_approval', trust: { level: 'watch', why: 'watching: it would not — …', watch: { wouldRun: false, check: 'limits', why: watch.why } }, confirm: { planHash: 'h' } })
    expect(single.trust.watch).not.toHaveProperty('steps')
    expect(single.next).toMatch(/^Nothing has changed yet\. The person who asked can approve it with their authenticator code/)
    const steps = [
      { step: 1, tool: 'set-price', level: 'watch', watched: true, wouldRun: true, check: null, why: null },
      { step: 2, tool: 'set-price', level: 'watch', watched: true, wouldRun: false, check: 'limits', why: 'too far' },
    ]
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-6', plan: { steps: 2 }, rule: { by: 'person', level: 'watch', why: 'watching: it would not — …', watch: { ...watch, changes: 2, steps } } })
    expect(answerOf(await runToolForClaude(principal, reaching, { business: principal.business.name })).trust.watch).toEqual({ wouldRun: false, check: 'limits', why: watch.why, steps: { total: 2, wouldRun: 1 } })
  })

  it('NA — scheduled by "Claude\'s changes need no approval": runs_by_rule, marked, and the next step names the switch', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-7', rule: { by: 'rule', level: 'auto', executeAfter: '2026-10-20T12:00:20.000Z', noApproval: true } })
    const answer = answerOf(await runToolForClaude(principal, reaching, { business: 'Xavia Racing' }))
    expect(answer).toMatchObject({
      status: 'runs_by_rule',
      approvalId: 'approval-7',
      runsAt: '2026-10-20T12:00:20.000Z',
      // The page of this business, when there are several.
      stopAt: `https://web.example.test${process.env.NEXUS_WORKSPACES_ENABLED === '1' ? '/w/business-1' : ''}/fleet/approvals?item=approval-7`,
      trust: { level: 'auto', noApproval: true },
      next: 'Xavia Racing turned on "Claude\'s changes need no approval": nobody needs to approve it. It runs at runsAt, after a short '
        + 'window in which anyone with permission can stop it in the Nexus Approvals page. Call approval-status with the approvalId '
        + 'to see what became of it; undo-change puts it back where it can.',
    })
    expect(db.agentRun.update.mock.calls.at(-1)![0].data).toMatchObject({ status: 'done', ok: true, output: { mode: 'no-approval', approvalId: 'approval-7' } })
    // By the kind's own rule: the words it always had, and no marker.
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-8', rule: { by: 'rule', level: 'auto', executeAfter: '2026-10-20T12:00:20.000Z' } })
    const byRule = answerOf(await runToolForClaude(principal, reaching, { business: 'Xavia Racing' }))
    expect(byRule.trust).toEqual({ level: 'auto' })
    expect(byRule.next).toMatch(/^Xavia Racing lets Claude run this change by its rule \(auto, inside its limits\)/)
    expect(db.agentRun.update.mock.calls.at(-1)![0].data).toMatchObject({ output: { mode: 'auto' } })
  })

  it('set to confirm, the next step names the code as well as the Approvals page', async () => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-4', rule: { by: 'person', level: 'confirm', confirm: { summary: 's', planHash: 'h' } } })
    expect(answerOf(await runToolForClaude(principal, reaching, { business: 'Xavia Racing' })).next)
      .toMatch(/^Nothing has changed yet\. The person who asked can approve it with their authenticator code \(confirm\)/)
  })
})

describe('C7 / item 7 — a secret argument never reaches the run record', () => {
  beforeEach(() => {
    gate.runOrQueueTool.mockReset()
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'queued', approvalId: 'approval-1' })
    db.agentRun.create.mockClear()
  })

  it('a tool\'s own (create-meta-boost\'s ad code, meta-partnership-content\'s ad codes)', async () => {
    await runToolForClaude(principal, getTool('create-meta-boost')!, { source: 'creator-instagram-code', adCode: 'SECRET_CODE_1', business: principal.business.name })
    await runToolForClaude(principal, getTool('meta-partnership-content')!, { view: 'lookup', adCodes: ['SECRET_CODE_2'] })
    const inputs = db.agentRun.create.mock.calls.map((call) => (call[0] as { data: { input: { args: Record<string, unknown> } } }).data.input)
    expect(inputs[0]!.args).toEqual({ source: 'creator-instagram-code', adCode: '[redacted]' })
    expect(inputs[1]!.args).toEqual({ view: 'lookup', adCodes: '[redacted]' })
    // The gate still gets the code: it seals it where the request is stored.
    expect(gate.runOrQueueTool.mock.calls[0]![1]).toMatchObject({ adCode: 'SECRET_CODE_1' })
  })

  it('a secret Nexus cannot store (no encryption key: the gate\'s refusal in words) ends the run as failed, never crashed, and Claude reads the words', async () => {
    const words = 'create-meta-boost: Nexus could not encrypt its secret argument adCode (no encryption key is set up), so the request was not stored.'
    gate.runOrQueueTool.mockResolvedValue({ ok: false, mode: 'error', error: words })
    db.agentRun.update.mockClear()
    const result = await runToolForClaude(principal, getTool('create-meta-boost')!, { source: 'creator-instagram-code', adCode: 'SECRET_CODE_1', business: principal.business.name })
    const finished = (db.agentRun.update.mock.calls.at(-1)![0] as { data: Record<string, unknown> }).data
    expect(finished).toMatchObject({ status: 'failed', ok: false, errorMessage: words })
    expect(JSON.stringify(finished)).not.toContain('crashed')
    expect(JSON.stringify(result.content)).toContain('no encryption key is set up')
    expect(JSON.stringify(result)).not.toContain('SECRET_CODE_1')
  })

  it('nor one inside a change plan\'s steps', async () => {
    const steps = [{ tool: 'create-meta-boost', args: { source: 'creator-instagram-code', adCode: 'SECRET_CODE_1', name: 'Creator boost' } }]
    await runToolForClaude(principal, getTool('submit-change-plan')!, { title: 'Boosts', steps, business: principal.business.name })
    const input = (db.agentRun.create.mock.calls[0]![0] as { data: { input: unknown } }).data.input
    expect(input).toMatchObject({ args: { title: 'Boosts', steps: [{ tool: 'create-meta-boost', args: { source: 'creator-instagram-code', adCode: '[redacted]', name: 'Creator boost' } }] } })
    expect(JSON.stringify(input)).not.toContain('SECRET_CODE_1')
  })
})

describe('Round 36 — pictures, and the words of buyers', () => {
  beforeEach(() => { gate.runOrQueueTool.mockReset(); db.agentRun.create.mockClear(); db.agentRun.update.mockClear() })
  const reader = (over: Partial<AgentTool> = {}) => ({ name: 'a-read', readOnly: true, category: 'comms', requires: ['messages.view'], ...over }) as unknown as AgentTool
  const picture = (data = 'AAAA', mimeType = 'image/jpeg') => ({ mimeType, data })
  const give = async (outcome: Record<string, unknown>, tool = reader(), args: Record<string, unknown> = {}) => {
    gate.runOrQueueTool.mockResolvedValue({ ok: true, mode: 'executed', data: { chatId: 'c1' }, ...outcome })
    const { content } = await runToolForClaude(principal, tool, args)
    return { text: JSON.parse((content[0] as { text: string }).text), pictures: content.slice(1), run: JSON.stringify([db.agentRun.create.mock.calls, db.agentRun.update.mock.calls]) }
  }

  it('each picture stands after the text as an MCP image; the run never holds one', async () => {
    const { text, pictures, run } = await give({ images: [picture('UElDMQ'), picture('UElDMg', 'image/png')] })
    expect(text).toEqual({ business: XAVIA, chatId: 'c1' })
    expect(pictures).toEqual([{ type: 'image', data: 'UElDMQ', mimeType: 'image/jpeg' }, { type: 'image', data: 'UElDMg', mimeType: 'image/png' }])
    expect(run).not.toContain('UElDM')
  })
  it('over the limit, or of another kind: left out and said; the answer stays whole', async () => {
    expect(await give({ images: Array.from({ length: 6 }, () => picture()) })).toMatchObject({ text: { chatId: 'c1', picturesLeftOut: expect.stringMatching(/^2 of 6 pictures/) }, pictures: { length: 4 } })
    expect(await give({ images: [picture('A'.repeat(1_000_000)), picture('B'.repeat(600_000)), picture('C')] })).toMatchObject({ text: { picturesLeftOut: expect.stringMatching(/^1 of 3/) }, pictures: { length: 2 } })
    expect(await give({ images: [picture('AAAA', 'image/svg+xml'), picture('')] })).toMatchObject({ text: { picturesLeftOut: expect.stringMatching(/^2 of 2/) }, pictures: { length: 0 } })
  })
  it('words under buyerWrote: the note at the top, once, and the mark on the run (never the words); no such words: neither', async () => {
    const heard = await give({ data: { chats: [{ buyerWrote: 'pay me back' }] } })
    expect(Object.keys(heard.text)).toEqual(['business', 'aboutTheWords', 'chats'])
    expect(heard.run).toContain('"outsideWords":true')
    expect(heard.run).not.toContain('pay me back')
    expect((await give({ data: { aboutTheWords: 'its own note', buyerWrote: 'x' } })).text.aboutTheWords).toBe('its own note')
    db.agentRun.update.mockClear()
    const plain = await give({ data: { products: [] } })
    expect(plain.text).toEqual({ business: XAVIA, products: [] })
    expect(plain.run).not.toContain('outsideWords')
    // A tool of another team has no such key: it gets the note too.
    expect((await give({ data: { comments: [] } }, reader({ name: 'meta-comments' }))).text.aboutTheWords).toContain('people outside')
  })
  it('what somebody typed to find a person, and our words to a buyer, do not stand on the run; a fault keeps only its name', async () => {
    expect((await give({}, reader({ personalArgs: ['search'] }), { search: 'Mario Rossi', limit: 5 })).run).toMatch(/"search":"\(not kept here\)","limit":5/)
    gate.runOrQueueTool.mockRejectedValue(Object.assign(new Error('Invalid value: "pay me back"'), { name: 'PrismaClientValidationError', code: 'P2000' }))
    db.agentRun.update.mockClear()
    const result = await runToolForClaude(principal, reader(), {})
    expect(result.isError).toBe(true)
    const run = JSON.stringify(db.agentRun.update.mock.calls)
    expect(run).toContain('PrismaClientValidationError P2000')
    expect(run).not.toContain('pay me back')
  })
})
