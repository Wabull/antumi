import type { Terminal } from '@antumi/protocol'
import type { CoreState } from './core-store'
import type { WindowState } from './window-store'

// Where a passage of the terminal goes: the conversation whose agent runs it, else the chat the
// user currently has open, matching the active section (a task's included).
export function quoteTarget(w: WindowState, state: Pick<CoreState, 'tasks'>, terminal: Terminal | undefined): string | null {
  if (terminal?.conversationId) return terminal.conversationId
  if (w.settingsOpen || w.marketOpen || w.overviewOpen || w.inboxOpen || w.worktreesOpen || w.routinesOpen) return null
  if (w.section === 'conversations') return w.selectedConversationId
  if (w.section === 'tasks') return w.selectedId ? state.tasks[w.selectedId]?.conversationId ?? null : null
  return null
}
