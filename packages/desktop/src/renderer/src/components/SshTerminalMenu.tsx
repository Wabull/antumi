import { useCallback, useEffect, useState } from 'react'
import type { SshConfigHost } from '@antumi/protocol'
import { t } from '../i18n'
import { openSshTerminal, perform, useHostKey } from '../core-store'
import { setHostPreference, useHostPreferences } from '../host-preferences'
import { useOutOfReach } from '../host-links'
import { firstServer, offeredServers, type SshServer } from '../ssh-servers'
import { HostIcon } from './HostIcon'
import { Popover } from './Popover'
import { moveFocus } from './TerminalCommandsMenu'

function ServerRow({ server, busy, onConnect, onForget }: { server: SshServer; busy: boolean; onConnect: () => void; onForget?: () => void }) {
  return (
    <li className="menu-row terminal-command-row">
      <button type="button" className="menu-item terminal-command-item" disabled={busy} onClick={onConnect} onKeyDown={moveFocus}>
        <span className="terminal-command-text">
          <span className="menu-item-title">{server.destination}</span>
          {server.address && <span className="terminal-command-line mono">{server.address}</span>}
        </span>
      </button>
      {onForget && (
        <button type="button" className="icon-button" aria-label={t('SshTerminalMenu.forget', { server: server.destination })} title={t('SshTerminalMenu.forget', { server: server.destination })} onClick={onForget}>×</button>
      )}
    </li>
  )
}

function SshTerminalMenu({ onClose }: { onClose: () => void }) {
  const host = useHostKey()
  const recent = useHostPreferences((p) => p.recentSshServers)
  const [config, setConfig] = useState<readonly SshConfigHost[]>([])
  const [query, setQuery] = useState('')
  const [connecting, setConnecting] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    void perform(host, (rpc) => rpc.call('terminals.sshHosts', {})).then((hosts) => { if (current && hosts) setConfig(hosts) })
    return () => { current = false }
  }, [host])
  const offered = offeredServers(query, recent, config)
  const busy = connecting !== null

  const connect = async (destination: string) => {
    if (busy) return
    setConnecting(destination)
    const terminal = await openSshTerminal(host, destination)
    setConnecting(null)
    if (terminal) onClose()
  }

  const typed = offered.typed && (
    <ul className="menu-list">
      <ServerRow server={{ destination: t('SshTerminalMenu.connectTo', { server: offered.typed }), address: null }} busy={busy} onConnect={() => offered.typed && void connect(offered.typed)} />
    </ul>
  )
  const nothing = offered.recent.length === 0 && offered.config.length === 0

  return (
    <Popover label={t('SshTerminalMenu.title')} onClose={onClose}>
      <div className="terminal-commands">
        <input
          className="input menu-search terminal-commands-search"
          value={query}
          readOnly={busy}
          autoFocus
          spellCheck={false}
          autoCapitalize="off"
          aria-invalid={offered.invalid || undefined}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              const first = query.trim() ? firstServer(query, offered) : null
              if (first) void connect(first)
            } else moveFocus(event)
          }}
          placeholder={t('SshTerminalMenu.placeholder')}
          aria-label={t('SshTerminalMenu.server')}
        />
        <div className="ssh-terminal-servers">
          {offered.typedFirst && typed}
          {offered.recent.length > 0 && (
            <>
              <div className="menu-label">{t('SshTerminalMenu.recent')}</div>
              <ul className="menu-list">
                {offered.recent.map((server) => (
                  <ServerRow
                    key={server.destination}
                    server={server}
                    busy={busy}
                    onConnect={() => void connect(server.destination)}
                    onForget={() => setHostPreference(host, 'recentSshServers', recent.filter((each) => each !== server.destination))}
                  />
                ))}
              </ul>
            </>
          )}
          {offered.config.length > 0 && (
            <>
              <div className="menu-label">{t('SshTerminalMenu.config')}</div>
              <ul className="menu-list">
                {offered.config.map((server) => <ServerRow key={server.destination} server={server} busy={busy} onConnect={() => void connect(server.destination)} />)}
              </ul>
            </>
          )}
          {!offered.typedFirst && typed}
        </div>
        {offered.invalid && <p className="menu-note" role="alert">{t('BackendLocation.sshHostInvalid')}</p>}
        {nothing && !query.trim() && <p className="menu-note">{t('SshTerminalMenu.empty')}</p>}
        <div className="menu-separator" />
        <p className="menu-note" role="status">{connecting !== null ? t('SshTerminalMenu.connecting', { server: connecting }) : t('SshTerminalMenu.terminalOnly')}</p>
      </div>
    </Popover>
  )
}

// Beside the terminal panel's +, which opens a shell on this computer: a tab on a server instead.
export function SshTerminalButton() {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const away = useOutOfReach()
  return (
    <span className="menu-anchor">
      <button
        type="button"
        className="tool-button terminal-tab-add"
        aria-label={t('SshTerminalMenu.title')}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-tooltip={open ? undefined : away ?? t('SshTerminalMenu.title')}
        disabled={away !== null}
        onClick={() => setOpen(!open)}
      >
        <HostIcon kind="ssh" />
      </button>
      {open && <SshTerminalMenu onClose={close} />}
    </span>
  )
}
