'use client'

/**
 * The top bar of Nexus Advertising: the name, is Nexus working, is it the same as at Amazon, one Stop for everything,
 * search, the business, the theme and the notices. The same surface and the same parts as Commerce's bar
 * (`_shared/AppTopBar.tsx`, `_shared/app-topbar.css`), so both platforms read as one house.
 *
 * On a phone the state and the Stop give way to the search and the business, as Commerce's bar does with its own middle
 * part; there the Control room says the state and stops.
 */
import { useEffect, useState } from 'react'
import { CheckCheck, CircleHelp, Monitor, Moon, Search, Sun, TriangleAlert, Zap } from 'lucide-react'
import { ProfileSwitcher } from '@/app/_shared/ProfileSwitcher'
import NotificationsBell from '@/components/NotificationsBell'
import { SearchTrigger } from '@/design-system/components/SearchTrigger'
import { ToolbarButton } from '@/design-system/components/ToolbarButton'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useTheme } from '@/lib/theme/use-theme'
import { AdsLink } from './AdsLink'
import { useFrameFacts } from './FrameFacts'
import { stateWords, trustWords } from './frameFacts'
import { ADS_ROOT, PARTS } from './menu'
import { StopWindow } from './StopWindow'
import styles from './frame.module.css'

const openSearch = () => window.dispatchEvent(new CustomEvent('nexus:open-command-palette'))

/** Is Nexus working, does it hold the same as Amazon, and the Stop. Nothing is said about what was not read. */
function State() {
  const { state, trust, readState } = useFrameFacts()
  const { status, has } = useAuth()
  const [window_, setWindow] = useState<'stop' | 'start' | null>(null)
  const on = stateWords(state), same = trustWords(trust)
  const mayStop = status !== 'authed' || has('ads.automation.manage')
  const Same = same?.tone === 'good' ? CheckCheck : same?.tone === 'quiet' ? CircleHelp : TriangleAlert
  return (
    <div className={styles.state}>
      {on && (
        <AdsLink className={styles.fact} data-tone={on.tone} href={`${ADS_ROOT}/rules-automation/control-room`} title="The switch of the Amazon automation. eBay and Claude have their own.">
          <Zap size={14} aria-hidden /><b>{on.head}</b><span className={styles.more}>{on.more}</span>
        </AdsLink>
      )}
      {same && (
        <AdsLink className={`${styles.fact} ${styles.same}`} data-tone={same.tone} href={`${ADS_ROOT}/settings?tab=trust`} title={`${same.text}. Your ads as Nexus holds them, compared with Amazon. Open Trust to see it line by line.`}><Same size={14} aria-hidden /><span>{same.text}</span></AdsLink>
      )}
      <Button size="xs" className={styles.stop} heldReason={mayStop ? null : 'Stopping needs the ads automation permission'}
        aria-label={on?.stopped ? 'Start again' : 'Stop everything: Amazon, eBay, rules, plans and Claude'} onClick={() => setWindow(on?.stopped ? 'start' : 'stop')}>
        {on?.stopped ? 'Start' : 'Stop all'}
      </Button>
      {window_ && <StopWindow mode={window_} onClose={() => setWindow(null)} onDone={readState} />}
    </div>
  )
}

export function AdsTopBar() {
  // The key the search listens for; read after mount, as the server does not know the machine.
  const [mac, setMac] = useState(true)
  useEffect(() => { setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) }, [])
  // This hook also puts the theme on the page, so the bar that owns the button must own the hook.
  const { mode, cycleTheme } = useTheme()
  const Theme = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor
  const next = mode === 'light' ? 'Switch to dark mode' : mode === 'dark' ? 'Switch to system theme' : 'Switch to light mode'
  return (
    <header className="nds-topbar" role="banner" data-print-hide>
      <AdsLink href={PARTS[0]!.href} className={`nds-topbar-brand ${styles.brand}`} aria-label="Nexus Advertising, overview">
        <span className="logo" aria-hidden>N</span><span className={styles.word} aria-hidden>Advertising</span>
      </AdsLink>
      <div className={`nds-topbar-context ${styles.context}`}><State /></div>
      <div className={`nds-topbar-search ${styles.search}`}>
        <span className="nds-topbar-search-compact"><ToolbarButton icon={<Search size={16} />} label="Search" onClick={openSearch} /></span>
        <SearchTrigger className="nds-topbar-field" placeholder="Jump to anything…" ariaLabel="Search" icon={<Search size={15} />} onOpen={openSearch}
          adornment={<><kbd className="nds-kbd">{mac ? '⌘' : 'Ctrl'}</kbd><kbd className="nds-kbd">K</kbd></>} />
      </div>
      <div className="nds-topbar-utility">
        <ProfileSwitcher />
        <span className="nds-tdivider" aria-hidden />
        <ToolbarButton icon={<Theme size={16} />} label={next} onClick={cycleTheme} />
        <span className="nds-topbar-bell"><NotificationsBell /></span>
      </div>
    </header>
  )
}
