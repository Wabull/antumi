import type { AgentGroup, AgentProfile, ConversationSort } from '@antumi/protocol'
import { groupSections } from './agent-groups'
import { itemPinned, sortItems, type ItemPriorities, type ListItem } from './conversation-list-items'
import { t } from './i18n'
import { itemAgent } from './pinned-agent-items'
import type { Preferences } from './preferences'
import { applySidebarOrder } from './sidebar-order'

export type AgentGroupEntry = { profile: AgentProfile; items: ListItem[] }
export type AgentGroupSection = { id: string; label: string; items: AgentGroupEntry[] }

export const agentGroupRowScope = (id: string) => `agent-group:${id}`

export function arrangeAgentGroups(items: readonly ListItem[], profiles: readonly AgentProfile[], groups: readonly AgentGroup[], options: {
  kinds: Preferences['conversationKinds']
  sort: ConversationSort
  priorities?: ItemPriorities
  match: ((item: ListItem) => boolean) | null
  named: ReadonlySet<string>
  order: Readonly<Record<string, readonly string[]>> | null
}): { sections: AgentGroupSection[]; rest: ListItem[] } {
  const { kinds, sort, match, named, order, priorities } = options
  const byProfile = new Map<string, ListItem[]>(profiles.map((profile) => [profile.id, []]))
  const rest: ListItem[] = []
  for (const item of items) {
    const own = byProfile.get(itemAgent(item) ?? '')
    // Pinned chats keep their own section, including when their agent is collapsed.
    if (!own || itemPinned(item)) rest.push(item)
    else if (!match || match(item)) own.push(item)
  }
  const showEmpty = kinds === 'all' || kinds === 'conversations'
  const entries = profiles.flatMap((profile): AgentGroupEntry[] => {
    const own = byProfile.get(profile.id) ?? []
    if (own.length === 0 && (!showEmpty || (match && !named.has(profile.id)))) return []
    const sorted = sortItems(own, sort, priorities)
    return [{ profile, items: order ? applySidebarOrder(sorted, order[agentGroupRowScope(profile.id)] ?? [], (item) => item.id, 'first') : sorted }]
  })
  const ungrouped = t('AgentGroups.ungrouped')
  const sections = groupSections(entries, ({ profile }) => profile.groupId, groups, ungrouped)
    .map((section) => ({ ...section, label: section.label ?? ungrouped }))
  return { sections, rest }
}
