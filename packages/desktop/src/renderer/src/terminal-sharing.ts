import type { Terminal } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { insertIntoComposer } from './composer-insertions'
import { perform } from './core-store'
import { t } from './i18n'
import { thisPanelKind } from './panel-window-kind'

// Hands a terminal to a conversation's agent, or takes it back (null). The agent is told by the user's next
// message, which the input is given the start of.
export async function shareTerminal(host: HostKey, terminal: Terminal, conversationId: string | null): Promise<boolean> {
  const done = await perform(host, (rpc) => rpc.call('terminals.share', { id: terminal.id, conversationId }))
  if (!done) return false
  // A panel in its own window has no input beside it.
  if (conversationId && !thisPanelKind()) insertIntoComposer(conversationId, { text: t('ShareTerminal.composer', { terminal: terminal.ssh ?? terminal.title }), images: [] })
  return true
}
