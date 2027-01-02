import { useCallback, useState } from 'react'
import { canShareTerminal, workspaceReadOnlyFor, type Terminal } from '@antumi/protocol'
import { t } from '../i18n'
import { useCore, useHostKey, useSharedTerminalsSupported, useWindowAndCore } from '../core-store'
import { useOutOfReach } from '../host-links'
import { hostOf } from '../hosts'
import { quoteTarget } from '../quote-target'
import { shareTerminal } from '../terminal-sharing'
import { ProfileAvatar } from './AgentAvatar'
import { AgentIcon, HandoffIcon } from './icons'
import { Popover } from './Popover'

function ShareTerminalMenu({ terminal, onClose }: { terminal: Terminal; onClose: () => void }) {
  const host = useHostKey()
  const front = useWindowAndCore((w, s) => quoteTarget(w, s, undefined))
  const target = useCore((s) => (front ? s.conversations[front] : undefined))
  const holder = useCore((s) => (terminal.sharedWith ? s.conversations[terminal.sharedWith] : undefined))
  const [busy, setBusy] = useState(false)
  const share = async (conversationId: string | null) => {
    setBusy(true)
    const done = await shareTerminal(host, terminal, conversationId)
    setBusy(false)
    if (done) onClose()
  }
  if (terminal.sharedWith) {
    return (
      <Popover label={t('ShareTerminal.shared')} onClose={onClose} align="end">
        <div className="share-terminal">
          <p className="share-terminal-title">{t('ShareTerminal.sharedWith', { title: holder?.title ?? t('BrowserPanel.conversation') })}</p>
          <p className="muted">{t('ShareTerminal.sharedHint')}</p>
          <button type="button" className="button" disabled={busy} autoFocus onClick={() => void share(null)}>{t('ShareTerminal.takeBack')}</button>
        </div>
      </Popover>
    )
  }
  const usable = target && hostOf(target.id) === host && target.archivedAt == null ? target : null
  return (
    <Popover label={t('ShareTerminal.share')} onClose={onClose} align="end">
      <div className="share-terminal">
        <p className="share-terminal-title">{usable ? t('ShareTerminal.shareWith', { title: usable.title }) : t('ShareTerminal.openConversation')}</p>
        {usable && (
          <ul className="muted">
            <li>{t('ShareTerminal.sees')}</li>
            <li>{workspaceReadOnlyFor(usable) ? t('ShareTerminal.readsOnly') : t('ShareTerminal.types')}</li>
            <li>{t('ShareTerminal.secrets')}</li>
            <li>{t('ShareTerminal.fullScreen')}</li>
          </ul>
        )}
        <button type="button" className="button primary" disabled={!usable || busy} autoFocus onClick={() => usable && void share(usable.id)}>{t('ShareTerminal.share')}</button>
      </div>
    </Popover>
  )
}

// Hands the terminal in front to the agent of the conversation in front, or takes it back.
export function ShareTerminalButton({ terminal }: { terminal: Terminal | undefined }) {
  const supported = useSharedTerminalsSupported()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const away = useOutOfReach()
  const holder = useCore((s) => (terminal?.sharedWith ? s.conversations[terminal.sharedWith] : undefined))
  if (!supported || !terminal || !(terminal.sharedWith || canShareTerminal(terminal))) return null
  const label = terminal.sharedWith ? t('ShareTerminal.shared') : t('ShareTerminal.share')
  return (
    <span className="menu-anchor">
      <button
        type="button"
        className="tool-button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-active={terminal.sharedWith ? true : undefined}
        data-tooltip={open ? undefined : away ?? label}
        disabled={away !== null}
        onClick={() => setOpen(!open)}
      >
        {!terminal.sharedWith ? <HandoffIcon /> : <span className="terminal-tab-agent" aria-hidden="true">{holder?.profile ? <ProfileAvatar profile={holder.profile} /> : <AgentIcon agent={holder?.agent ?? null} />}</span>}
      </button>
      {open && <ShareTerminalMenu terminal={terminal} onClose={close} />}
    </span>
  )
}
