import type { AgentGroup, AgentProfile, Conversation, ConversationSort } from '@antumi/protocol'
import { groupSections, UNGROUPED } from './agent-groups'
import { agentHome } from './agent-home'
import { conversationItem, itemPinned, sortItems, type ItemPriorities, type ListItem } from './conversation-list-items'
import { t } from './i18n'
import { itemAgent } from './pinned-agent-items'
import type { Preferences } from './preferences'
import { AGENT_GROUP_ORDER_SCOPE, applySidebarOrder } from './sidebar-order'

export type AgentGroupEntry = { profile: AgentProfile; home: Conversation | null; homeSupported: boolean; items: ListItem[] }
export type AgentGroupSection = { id: string; label: string; tone?: number; items: AgentGroupEntry[]; avatars: readonly AgentProfile[] }

export const agentGroupRowScope = (id: string) => `agent-group:${id}`

export function arrangeAgentGroups(items: readonly ListItem[], profiles: readonly AgentProfile[], groups: readonly AgentGroup[], options: {
  kinds: Preferences['conversationKinds']
  sort: ConversationSort
  priorities?: ItemPriorities
  match: ((item: ListItem) => boolean) | null
  named: ReadonlySet<string>
  order: Readonly<Record<string, readonly string[]>> | null
  homeConversations: Readonly<Record<string, Conversation>> | null
}): { sections: AgentGroupSection[]; rest: ListItem[] } {
  const { kinds, sort, match, named, order, priorities, homeConversations } = options
  const homes = new Map(profiles.map((profile) => [profile.id, homeConversations ? agentHome(profile, homeConversations) : null]))
  const homeIds = new Set([...homes.values()].flatMap((home) => home ? [home.id] : []))
  const byProfile = new Map<string, ListItem[]>(profiles.map((profile) => [profile.id, []]))
  const rest: ListItem[] = []
  for (const item of items) {
    // Home is the agent row even when core has pinned its conversation.
    if (item.kind === 'conversation' && homeIds.has(item.id)) continue
    const own = byProfile.get(itemAgent(item) ?? '')
    // Pinned chats keep their own section, including when their agent is collapsed.
    if (!own || itemPinned(item)) rest.push(item)
    else if (!match || match(item)) own.push(item)
  }
  const showEmpty = kinds === 'all' || kinds === 'conversations'
  const entries = profiles.flatMap((profile): AgentGroupEntry[] => {
    const own = byProfile.get(profile.id) ?? []
    const home = homes.get(profile.id) ?? null
    if (own.length === 0 && (!showEmpty || (match && !named.has(profile.id) && !(home && match(conversationItem(home)))))) return []
    const sorted = sortItems(own, sort, priorities)
    return [{ profile, home, homeSupported: homeConversations !== null, items: order ? applySidebarOrder(sorted, order[agentGroupRowScope(profile.id)] ?? [], (item) => item.id, 'first') : sorted }]
  })
  const ungrouped = t('AgentGroups.ungrouped')
  const avatars = new Map<string, AgentProfile[]>()
  // A member keeps its place in the header when activity, filters, or search results change.
  for (const profile of [...profiles].sort((a, b) => a.id.localeCompare(b.id))) {
    if (!profile.groupId) continue
    const sample = avatars.get(profile.groupId) ?? []
    if (sample.length < 3) {
      sample.push(profile)
      avatars.set(profile.groupId, sample)
    }
  }
  const sections = groupSections(entries, ({ profile }) => profile.groupId, groups, ungrouped)
    .map((section) => ({ ...section, label: section.label ?? ungrouped, avatars: avatars.get(section.id) ?? [] }))
  if (!order) return { sections, rest }
  const configured = sections.filter(({ id }) => id !== UNGROUPED)
  const ordered = applySidebarOrder(configured, order[AGENT_GROUP_ORDER_SCOPE] ?? [], (section) => section.id, 'first')
  return { sections: [...ordered, ...sections.filter(({ id }) => id === UNGROUPED)], rest }
}
