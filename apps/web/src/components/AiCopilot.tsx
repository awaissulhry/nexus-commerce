'use client'

/**
 * ACP.2b/7 — the page copilot drawer (shared).
 *
 * A self-contained floating "Ask AI" widget that talks to the copilot
 * (POST /api/agent/chat) with the current page context. The model reads /
 * analyses / drafts via the tool registry and can PREPARE high-stakes
 * actions, which queue in the approval inbox (never applied directly).
 *
 * Droppable on ANY page: pass `pageContext` (route drives the model's
 * page-aware framing on the backend) plus optional `title` + `suggestions`
 * to tailor the drawer's copy to that page's task (ACP.7).
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Sparkles, Send, X, Loader2, Wrench, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getBackendUrl } from '@/lib/backend-url'
import { ASK_AI_MARK, OPEN_COPILOT_EVENT } from './copilotPages'
import { fabOnPage } from '@/design-system/lib'

interface ChatMsg {
  role: 'user' | 'assistant'
  content: string
  toolsUsed?: string[]
}

const MUTATING_TOOLS = new Set([
  'apply-content',
  'set-price',
  'publish-listing',
  'send-customer-message',
])

const DEFAULT_SUGGESTIONS = [
  'How are sales tracking this month?',
  'What looks anomalous right now?',
  'What should I act on next?',
]

export default function AiCopilot({
  pageContext,
  title = 'Copilot',
  suggestions = DEFAULT_SUGGESTIONS,
  placeholder = 'Ask…',
}: {
  pageContext: { route: string; productId?: string }
  title?: string
  suggestions?: string[]
  placeholder?: string
}) {
  const backend = getBackendUrl()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const askRef = useRef<HTMLTextAreaElement>(null)
  /** The top bar has the button (every page with a top bar): nothing floats over the page's last row and its buttons. */
  const [inTopBar, setInTopBar] = useState(true)
  const { route } = pageContext
  useEffect(() => { setInTopBar(!!document.querySelector(`[${ASK_AI_MARK}]`)) }, [route])

  useEffect(() => {
    const toggle = () => setOpen((o) => !o)
    window.addEventListener(OPEN_COPILOT_EVENT, toggle)
    return () => window.removeEventListener(OPEN_COPILOT_EVENT, toggle)
  }, [])
  // Open: type at once. Esc closes, and the focus goes back to the button that opened it.
  useEffect(() => {
    if (!open) return
    const from = document.activeElement as HTMLElement | null
    askRef.current?.focus()
    return () => { if (from?.isConnected) from.focus() }
  }, [open])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, loading])

  const send = useCallback(async () => {
    const text = input.trim()
    if (!text || loading) return
    const next: ChatMsg[] = [...messages, { role: 'user', content: text }]
    setMessages(next)
    setInput('')
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`${backend}/api/agent/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: next.map((m) => ({ role: m.role, content: m.content })),
          pageContext,
        }),
      })
      const d = await res.json().catch(() => null)
      if (!res.ok || !d?.ok) {
        setError(d?.error ?? 'The copilot hit an error.')
        return
      }
      setMessages([
        ...next,
        { role: 'assistant', content: d.reply ?? '', toolsUsed: d.toolsUsed ?? [] },
      ])
    } catch {
      setError('Could not reach the copilot.')
    } finally {
      setLoading(false)
    }
  }, [input, loading, messages, backend, pageContext])

  return (
    <>
      {!open && !inTopBar && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          /* The DS launcher (`.nds-fab`, components.css; polish round 2, M7): position from --nds-fab-inset, its
             footprint published as --nds-fab-reserve-inline/-block for surfaces that reserve room instead (the
             shell's page end, the DS sticky action bar). Below `breakpoint.sm` it is a 44px icon at a 12px inset and
             the reserves shrink with it. Its name stays "Ask AI" when only the icon shows.
             DS.1 2026-09-01: measured covering 104x19px of the studio sheet's keyboard-hint strip. */
          /* While this button is on screen `<html>` carries `data-nds-fab-on-page` (the ref), and the surfaces that
             reserve its footprint read that, so a surface without it keeps its full width. The button's own marker
             stays for the page rules that still ask `:root:has([data-nds-fab])`. */
          ref={fabOnPage}
          data-nds-fab=""
          aria-label="Ask AI"
          className="nds-fab"
        >
          <Sparkles size={16} aria-hidden /> <span className="nds-fab-label">Ask AI</span>
        </button>
      )}

      {open && (
        <div
          role="dialog"
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}
          aria-label={`${title} copilot`}
          /* Under the top bar, never behind it: its title and close cross were hidden there (2026-12-24). */
          style={inTopBar ? { top: 'var(--nds-topbar-h)' } : undefined}
          className="fixed inset-y-0 right-0 z-50 w-full sm:w-[440px] bg-white dark:bg-slate-900 border-l border-default dark:border-slate-700 shadow-2xl flex flex-col"
        >
          <header className="flex items-center justify-between px-4 py-3 border-b border-default dark:border-slate-700">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-slate-700 dark:text-slate-300" />
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {title}
              </span>
              <span className="inline-flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded px-1.5 py-0.5">
                <ShieldCheck className="w-3 h-3" /> proposes · you approve
              </span>
            </div>
            <button
              type="button"
              aria-label="Close copilot"
              onClick={() => setOpen(false)}
              className="text-tertiary hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-5 h-5" />
            </button>
          </header>

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 && (
              <div className="text-base text-slate-500 dark:text-slate-400">
                <p className="mb-2">
                  Ask about this page. I read your data and draft suggestions;
                  any change I prepare is queued for your approval.
                </p>
                <ul className="list-disc pl-5 space-y-1 text-sm">
                  {suggestions.map((s, i) => (
                    <li key={i}>&ldquo;{s}&rdquo;</li>
                  ))}
                </ul>
              </div>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={cn(
                  'rounded-lg px-3 py-2 text-base',
                  m.role === 'user'
                    ? 'bg-slate-100 dark:bg-slate-800 ml-8'
                    : 'bg-white dark:bg-slate-900 border border-default dark:border-slate-700 mr-2',
                )}
              >
                <div className="whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
                  {m.content}
                </div>
                {m.role === 'assistant' && m.toolsUsed && m.toolsUsed.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-subtle dark:border-slate-800 text-sm text-tertiary dark:text-slate-500 inline-flex items-center gap-1.5 flex-wrap">
                    <Wrench className="w-3 h-3" />
                    used: {m.toolsUsed.join(' → ')}
                  </div>
                )}
                {m.role === 'assistant' &&
                  m.toolsUsed?.some((t) => MUTATING_TOOLS.has(t)) && (
                    <div className="mt-2 text-sm text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded px-2 py-1">
                      An action was prepared and{' '}
                      <span className="font-medium">queued for your approval</span>{' '}
                      — review it in{' '}
                      <a href="/settings/ai" className="underline hover:no-underline">
                        Settings → AI → Agent approvals
                      </a>
                      .
                    </div>
                  )}
              </div>
            ))}

            {loading && (
              <div className="inline-flex items-center gap-2 text-base text-slate-500 dark:text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" /> thinking + running
                tools…
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 rounded-md px-3 py-2 text-base text-rose-800 dark:text-rose-200"
              >
                {error}
              </div>
            )}
          </div>

          <div className="border-t border-default dark:border-slate-700 p-3">
            <div className="flex items-end gap-2">
              <textarea
                ref={askRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void send()
                  }
                }}
                rows={2}
                // Grows with the words, so that no line is cut in half; from seven lines on it scrolls.
                style={{ fieldSizing: 'content', maxHeight: 168 } as CSSProperties}
                placeholder={placeholder}
                disabled={loading}
                className="flex-1 resize-none text-base border border-default dark:border-slate-700 rounded-md px-3 py-2 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => void send()}
                disabled={loading || !input.trim()}
                aria-label="Send"
                className="h-10 w-10 flex-shrink-0 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 inline-flex items-center justify-center disabled:opacity-40"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </div>
            <p className="mt-1.5 text-sm text-tertiary dark:text-slate-500">
              Suggestions are free; high-stakes actions (pricing, publishing,
              messages) queue for your approval.
            </p>
          </div>
        </div>
      )}
    </>
  )
}
