'use client'

/**
 * Settings rebuild — Phase A.3
 *
 * The one save bar of every settings page that has a form.
 *
 * Pattern:
 *   1. <SettingsSaveBarProvider> wraps the shell, owns the bar state
 *      (idle / dirty / saving / saved / error).
 *   2. A page calls registerSettingsForm({ onSave, onDiscard, isDirty })
 *      via the useSettingsForm() hook on every render. The provider
 *      reflects that in the bar.
 *   3. <SettingsSaveBar> (the design system's EditModeBar) stands on top of the page while something is not saved: how many
 *      changes, Discard, Save; Ctrl/Cmd+S saves, and leaving the page asks first (both are the bar's own).
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { EditModeBar } from '@/design-system/patterns'
import { registerProfileChanges } from '@/lib/workspaces/unsaved-changes'
import styles from './settings.module.css'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

interface RegisteredForm {
  /** Stable id — usually the page route. Used to detect ownership. */
  id: string
  /** Called when the operator clicks Save (or hits Cmd+S). */
  onSave: () => Promise<void> | void
  /** Called when the operator clicks Discard. */
  onDiscard: () => void
  /** True when at least one field differs from the persisted value. */
  isDirty: boolean
  /** How many fields differ, when the page counts them. */
  count?: number
  /** Why it cannot be saved now ("Fix the marked field first"). */
  held?: string | null
}

interface SaveBarContextValue {
  /**
   * Pages call this on every render with their current state.
   * The provider stores the last registration; rendering the bar
   * is driven by that.
   */
  register: (form: RegisteredForm | null) => void
}

const SaveBarContext = createContext<SaveBarContextValue | null>(null)

export function SettingsSaveBarProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const [registered, setRegistered] = useState<RegisteredForm | null>(null)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const registeredRef = useRef<RegisteredForm | null>(null)
  registeredRef.current = registered
  useEffect(() => registerProfileChanges('settings', {
    isDirty: () => !!registeredRef.current?.isDirty,
    save: () => registeredRef.current?.onSave(),
    discard: () => registeredRef.current?.onDiscard(),
  }), [])

  // Pages may re-register on every render — collapse to a single
  // setState call when the relevant fields actually change. Without
  // this we'd reset the bar's saved/error state on every parent
  // re-render, which would dismiss "✓ Saved" before the user reads it.
  const register = useCallback((form: RegisteredForm | null) => {
    setRegistered((prev) => {
      if (form === null && prev === null) return prev
      if (
        prev &&
        form &&
        prev.id === form.id &&
        prev.isDirty === form.isDirty &&
        prev.count === form.count &&
        prev.held === form.held &&
        prev.onSave === form.onSave &&
        prev.onDiscard === form.onDiscard
      ) {
        return prev
      }
      return form
    })
  }, [])

  const value = useMemo<SaveBarContextValue>(() => ({ register }), [register])

  const runSave = useCallback(async () => {
    const current = registeredRef.current
    if (!current || !current.isDirty) return
    setStatus('saving')
    setError(null)
    try {
      await current.onSave()
      setStatus('saved')
      // Auto-clear the "Saved" pill after ~2s so the bar disappears
      // (it only stays visible while dirty OR while it has feedback
      // to display).
      setTimeout(() => {
        setStatus((s) => (s === 'saved' ? 'idle' : s))
      }, 2000)
    } catch (e) {
      setStatus('error')
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  const runDiscard = useCallback(() => {
    registeredRef.current?.onDiscard()
    setStatus('idle')
    setError(null)
  }, [])

  const bar = useMemo<Bar>(() => ({ count: registered?.isDirty ? registered.count ?? 1 : 0, known: registered?.count !== undefined, held: registered?.held ?? null, status, error, save: () => void runSave(), discard: runDiscard }), [registered, status, error, runSave, runDiscard])

  return <SaveBarContext.Provider value={value}><BarContext.Provider value={bar}>{children}</BarContext.Provider></SaveBarContext.Provider>
}

interface Bar { count: number; /** The page counts its changes; else the bar only says that there are some. */ known: boolean; held: string | null; status: SaveStatus; error: string | null; save: () => void; discard: () => void }
const BarContext = createContext<Bar | null>(null)

/** The one save bar, on top of the page (settings-shell). It stands only while something is not saved yet. */
export function SettingsSaveBar() {
  const bar = useContext(BarContext)
  if (!bar || bar.count === 0) return null
  const words = bar.known ? <><b>{bar.count} {bar.count === 1 ? 'change' : 'changes'}</b> not saved yet</> : <><b>Changes</b> not saved yet</>
  return (
    <div className={styles.save}>
      <EditModeBar count={bar.count} message={bar.error ? <span role="alert">{bar.error}</span> : words} busy={bar.status === 'saving'} onDiscard={bar.discard} onApply={bar.save} applyLabel="Save" applyHeldReason={bar.held} saveShortcut />
    </div>
  )
}

/**
 * Pages register themselves on every render via this hook. Pass
 * stable callbacks (useCallback) so the provider doesn't churn.
 *
 * Typical usage:
 *
 *   const [draft, setDraft] = useState(initial)
 *   const isDirty = !shallowEqual(draft, initial)
 *   useSettingsForm({
 *     id: 'settings/profile',
 *     isDirty,
 *     onSave: useCallback(async () => { await save(draft); refresh() }, [draft]),
 *     onDiscard: useCallback(() => setDraft(initial), [initial]),
 *   })
 *
 * Pages are NOT required to use this — pre-migration pages can
 * keep their own inline save buttons and the bar simply stays
 * hidden for them.
 */
export function useSettingsForm(form: RegisteredForm): void {
  const ctx = useContext(SaveBarContext)
  if (!ctx) {
    throw new Error(
      'useSettingsForm must be called within <SettingsSaveBarProvider>',
    )
  }
  useEffect(() => {
    ctx.register(form)
    return () => ctx.register(null)
  }, [ctx, form])
}
