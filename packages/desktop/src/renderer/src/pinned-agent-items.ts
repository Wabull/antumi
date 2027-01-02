import type { AgentProfile, Conversation, ConversationSort as SortBy } from '@antumi/protocol'
import { arrangeItems, itemArchived, itemPinned, itemSourceKey, sortItems, type ItemPriorities, type ListItem } from './conversation-list-items'
import type { Preferences } from './preferences'

type Kinds = Preferences['conversationKinds']

// The saved agent a row runs as: a conversation held as it, or a task given to it. A task given to
// a team is none's: its chat runs as the team's leader, which leads it and was not given it.
export function itemAgent(item: ListItem): string | null {
  if (item.kind === 'discussion') return null
  if (item.kind === 'task') return item.task.squadId ? null : item.task.profileId ?? item.conversation.profile?.id ?? null
  return item.conversation.profile?.id ?? null
}

// The agent each row is listed under, by the row's id: its own, or, for a delegated member, its
// caller's, so what a conversation hands out to other agents stays beneath it. One pinned or archived
// stands for itself, as does one whose caller is, or has no agent listed.
// listed: the agents with rows of their own; homes: each one's home, which is no row.
export function listedAgents(items: readonly ListItem[], listed: ReadonlySet<string>, homes: ReadonlyMap<string, Conversation | null>): ReadonlyMap<string, string> {
  const callers = new Map(items.flatMap((item) => { const key = itemSourceKey(item); return key === null ? [] : [[key, item] as const] }))
  const homeOf = new Map([...homes].flatMap(([agent, home]) => home ? [[home.id, agent] as const] : []))
  const agentOf = (item: ListItem, seen: ReadonlySet<string>): string | null => {
    const own = itemAgent(item)
    const caller = item.kind === 'conversation' ? item.conversation.parentConversationId : null
    if (!caller || seen.has(item.id) || itemPinned(item) || itemArchived(item)) return own
    const home = homeOf.get(caller)
    if (home) return home
    const from = callers.get(caller)
    if (!from || itemPinned(from) || itemArchived(from)) return own
    const agent = agentOf(from, new Set([...seen, item.id]))
    return agent && listed.has(agent) ? agent : own
  }
  return new Map(items.flatMap((item) => { const agent = agentOf(item, new Set()); return agent && listed.has(agent) ? [[item.id, agent] as const] : [] }))
}

export type PinnedAgentEntry = { profile: AgentProfile; items: ListItem[] }

// The conversation list split around its 智能体 section: each pinned agent with the rows that run as
// it, and the rest, left to the groups as before. A pinned agent's home is its row in the section,
// so it is listed nowhere else. Agents not pinned keep their rows where they were.
// items: every row the list holds, archived ones too. homes: each pinned agent's home, by agent.
// query: the search, '' when there is none; found: whether a row answers it, as the groups ask.
export function arrangePinnedAgents(items: readonly ListItem[], options: {
  agents: readonly AgentProfile[]
  homes: ReadonlyMap<string, Conversation>
  sort: SortBy
  kinds: Kinds
  showArchived: boolean
  query: string
  found: (item: ListItem) => boolean
  priorities?: ItemPriorities
}): { agents: PinnedAgentEntry[]; rest: ListItem[] } {
  const { agents, homes, sort, kinds, showArchived, query, found, priorities } = options
  const pinned = new Set(agents.map((profile) => profile.id))
  const homeIds = new Set([...homes.values()].map((home) => home.id))
  const under = listedAgents(items, pinned, homes)
  const held = new Map<string, ListItem[]>()
  const rest: ListItem[] = []
  for (const item of items) {
    if (homeIds.has(item.id)) continue
    const agent = under.get(item.id)
    if (agent) held.set(agent, [...held.get(agent) ?? [], item])
    else rest.push(item)
  }
  const needle = query.toLowerCase()
  const entries = agents.flatMap((profile) => {
    const own = held.get(profile.id) ?? []
    // Found by its name, or by what was said in its home: it shows with all it holds, as a
    // project found by name does.
    const home = homes.get(profile.id)
    const named = query !== '' && (profile.name.toLowerCase().includes(needle) || (home !== undefined && found({ kind: 'conversation', id: home.id, conversation: home })))
    const shown = query !== '' ? own.filter((item) => named || found(item)) : own.filter((item) => showArchived || !itemArchived(item))
    if (query !== '' && !named && shown.length === 0) return []
    // Kept to tasks or group chats, an agent with none of them is only in the way.
    if (kinds !== 'all' && kinds !== 'conversations' && shown.length === 0) return []
    // Pinned ones first, as the list has them, and archived ones last.
    const active = arrangeItems(shown.filter((item) => !itemArchived(item)), 'none', sort, { priorities }).flatMap((group) => group.items)
    return [{ profile, items: [...active, ...sortItems(shown.filter(itemArchived), sort, priorities)] }]
  })
  return { agents: entries, rest }
}
