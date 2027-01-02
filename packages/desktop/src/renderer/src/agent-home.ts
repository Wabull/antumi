import { homeFollows, isHome, type AgentProfile, type Conversation, type ConversationSearchHit } from '@antumi/protocol'
import { requestChatFind } from './chat-find-requests'
import { askConfirm } from './confirm-dialog'
import { perform, selectConversation, useCore } from './core-store'
import { t } from './i18n'
import { coreOf, hostOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

export function useAgentHomeSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-home') ?? false)
}

// The agent's home conversation, where this window has it and it is one still: core opens another
// once it was archived, or the agent changed what it runs on (isHome).
export function agentHome(profile: AgentProfile, conversations: Readonly<Record<string, Conversation>>): Conversation | null {
  const conversation = profile.homeConversationId ? conversations[profile.homeConversationId] : undefined
  return conversation && isHome(conversation, profile) ? conversation : null
}

type HomeMatch = { query: string; hit: ConversationSearchHit }

// A message match belongs to the Home that was searched, even if the saved Home has since changed.
export async function openAgentHome(host: HostKey, id: string, match?: HomeMatch, canShow?: (home: Conversation) => boolean): Promise<string | null> {
  const core = coreOf(host)
  const state = core.getState()
  const profile = state.agentProfiles[id]
  if (!profile || profile.archivedAt !== null) return null
  const known = agentHome(profile, state.conversations)
  if (known) return selectHome(host, known.id, match)
  if (match) return null
  const home = await perform(host, (rpc) => rpc.call('agentProfiles.openHome', { id }))
  return home && coreOf(host) === core && (!canShow || canShow(home)) ? show(host, id, home) : null
}

// Puts the one it has away and opens another, once the user says so: what was said there is no
// longer before the agent, though its memory is.
export async function resetAgentHome(host: HostKey, id: string): Promise<void> {
  const core = coreOf(host)
  const profile = core.getState().agentProfiles[id]
  if (!profile || profile.archivedAt !== null) return
  if (!await askConfirm({ message: t('AgentHome.resetConfirm', { name: profile.name }), confirm: t('AgentHome.reset') })) return
  if (coreOf(host) !== core) return
  const home = await perform(host, (rpc) => rpc.call('agentProfiles.resetHome', { id }))
  if (home && coreOf(host) === core) show(host, id, home)
}

// Core tells of both in its own time; the window goes there now.
function show(host: HostKey, id: string, home: Conversation): string | null {
  const core = coreOf(host)
  core.setState((state) => {
    const profile = state.agentProfiles[id]
    if (!profile || !homeFollows(home, profile)) return state
    return {
      conversations: { ...state.conversations, [home.id]: home },
      agentProfiles: { ...state.agentProfiles, [id]: { ...profile, homeConversationId: home.id } }
    }
  })
  const state = core.getState()
  const profile = state.agentProfiles[id]
  return profile && agentHome(profile, state.conversations)?.id === home.id ? selectHome(host, home.id) : null
}

function selectHome(host: HostKey, id: string, match?: HomeMatch): string | null {
  // A copied data folder can return a conversation that was removed by host deduplication.
  if (hostOf(id) !== host || (match && match.hit.conversationId !== id)) return null
  if (match) requestChatFind(id, match.query, match.hit.message)
  selectConversation(id)
  return id
}
