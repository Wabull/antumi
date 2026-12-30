import { conversationProject, type AgentProfile, type Conversation, type Discussion, type LineageNode, type PullRequestLink, type RpcConnection, type SquadRun, type Task } from '@antumi/protocol'
import { hostLocation, type HostKey } from '../../shared/backend-location'
import { UNGROUPED } from './agent-groups'
import { agentHome } from './agent-home'
import { attentionSummaryMode } from './attention-summaries'
import { hostLabel } from './backend-location-labels'
import { agentGroupRowScope, arrangeAgentGroups, type AgentGroupSection } from './conversation-agent-groups'
import { arrangeItems, compareGroups, compareItems, conversationItem, discussionItem, groupPriority, itemArchived, itemConversation, itemFamilies, itemMatches, itemPriorities, itemShown, mergePriorities, taskItem, type ItemGroup, type ItemPriorities, type ListItem, type OpenTodos } from './conversation-list-items'
import { listCandidate, pinnedAgentFamilies, pinnedAgentRows, visibleItems } from './conversation-list-lineage'
import { confirmedTeamRuns, isCurrentTeamRun, sidebarTeams, sidebarTeamStatus, type SidebarTeam } from './conversation-teams'
import { hostName } from './host-links'
import type { HostPreferences } from './host-preferences'
import type { CoreState } from './host-store'
import { getLanguage, t } from './i18n'
import { inOrder } from './merged-hosts'
import { APART, type MergedProjects, type ProjectPlace } from './merged-projects'
import type { MessageHits } from './message-hits'
import { arrangePinnedAgents, itemAgent, type PinnedAgentEntry } from './pinned-agent-items'
import { arrangePinnedDiscussions } from './pinned-discussion-items'
import { pinnedAgents } from './pinned-agents'
import type { Preferences } from './preferences'
import { placesName } from './project-names'
import { pullRequestLine } from './pull-requests'
import { AGENT_GROUP_ORDER_SCOPE, applySidebarOrder, orderSidebarGroups, PINNED_PROJECT_ORDER_SCOPE, TEAM_ORDER_SCOPE, unsavedGroups, type ProjectOrderScope } from './sidebar-order'
import { teamStatus } from './work-activity'

// The conversation list over every host: each host's part is arranged by itself, as the list of a
// window on that host alone, and kept while nothing on that host changed; the parts are then put
// together. With one host the list is its part.

export function headerReorderHostNames(hosts: readonly HostKey[]): ReadonlyMap<HostKey, string> {
  const names = new Map(hosts.map((host) => [host, hostName(host)]))
  const comparable = (name: string) => name.trim().replace(/\s+/g, ' ')
  const used = new Set<string>()
  const repeated = new Set<string>()
  for (const name of names.values()) {
    const key = comparable(name)
    if (used.has(key)) repeated.add(key)
    used.add(key)
  }
  // Reserve the ordinary names so a connection label cannot take another host's nickname.
  for (const [host, name] of names) {
    if (host === 'local' || !repeated.has(comparable(name))) continue
    const location = hostLocation(host)
    const place = location ? hostLabel({ name: null, location }) : host
    let unique = place
    for (let number = 2; used.has(comparable(unique)); number++) {
      unique = t('HostMark.of', { text: place, host: String(number) })
    }
    used.add(comparable(unique))
    names.set(host, unique)
  }
  return names
}

type HeaderOrderScope = typeof TEAM_ORDER_SCOPE | typeof AGENT_GROUP_ORDER_SCOPE

export const headerOrderId = (host: HostKey, scope: HeaderOrderScope, id: string): string => `${host} ${scope} ${id}`

// Chromium collapses runs of HTML whitespace in a button's accessible name.
const gripText = (text: string) => text.replace(/[ \t\n\f\r]+/g, ' ')

export function headerReorderLabels(headers: readonly { host: HostKey; id: string; name: string }[],
  scope: HeaderOrderScope, hostNames: ReadonlyMap<HostKey, string> | null): ReadonlyMap<string, string> {
  const used = new Set<string>()
  const repeated = new Set<string>()
  const composed = headers.map(({ host, id, name }) => {
    const action = t('ConversationList.reorderHeader', { name })
    const hostName = hostNames?.get(host)
    const label = gripText(hostName ? t('HostMark.of', { text: action, host: hostName }) : action)
    if (used.has(label)) repeated.add(label)
    used.add(label)
    return { host, key: headerOrderId(host, scope, id), label }
  })
  const labels = new Map(composed.map(({ key, label }) => [key, label]))
  // Reserve the complete ordinary labels first and assign fallbacks in saved identity order.
  const collisions = composed.filter(({ label }) => repeated.has(label))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  const nextNumber = new Map<string, number>()
  const kind = scope === TEAM_ORDER_SCOPE ? 'team' : 'group'
  for (const { host, key, label } of collisions) {
    const location = hostLocation(host)
    const place = host === 'local' ? t('HostMark.thisComputer') : location ? hostLabel({ name: null, location }) : host
    const contextual = (number: number) => gripText(t('ConversationList.reorderHeaderWithContext', { label, host: place, kind, number }))
    let number = nextNumber.get(label) ?? 1
    let unique = contextual(number)
    while (used.has(unique)) unique = contextual(++number)
    nextNumber.set(label, number + 1)
    used.add(unique)
    labels.set(key, unique)
  }
  return labels
}

type GroupBy = Preferences['conversationGroup']
type Kinds = Preferences['conversationKinds']

export type ListState = {
  conversations: Readonly<Record<string, Conversation>>
  discussions: Readonly<Record<string, Discussion>>
  tasks: Readonly<Record<string, Task>>
  squadRuns: Readonly<Record<string, SquadRun>>
  squads?: CoreState['squads']
  pullRequests: Readonly<Record<string, readonly PullRequestLink[]>>
  agentProfiles: Readonly<Record<string, AgentProfile>>
  agentGroups: CoreState['agentGroups']
  rpc: RpcConnection | null
  connection?: CoreState['connection']
  complete: boolean
}

export const listState = (s: CoreState, withTeams = false): ListState => ({
  conversations: s.conversations, discussions: s.discussions, tasks: s.tasks, squadRuns: withTeams ? confirmedTeamRuns(s) : s.squadRuns,
  pullRequests: s.pullRequests, agentProfiles: s.agentProfiles,
  agentGroups: s.agentGroups, rpc: s.rpc, complete: s.attentionSummaryMode === 'complete',
  ...(withTeams && { squads: s.squads, connection: s.connection })
})

export type ListPreferences = Pick<HostPreferences, 'pinnedAgentIds' | 'pinnedProjects' | 'conversationSidebarOrder' | 'projectNames'>
export const listPreferences = (p: HostPreferences): ListPreferences => ({ pinnedAgentIds: p.pinnedAgentIds, pinnedProjects: p.pinnedProjects, conversationSidebarOrder: p.conversationSidebarOrder, projectNames: p.projectNames })

// What a host's core offers. One out of reach shows what it last had, so whatever it holds is taken
// to be offered. Teams keeps its ordinary task rows as the fallback during a reconnect.
export function listFeatures({ rpc, complete, squads }: ListState, several: boolean): { discussions: boolean; tasks: boolean; profiles: boolean; homes: boolean } {
  const has = (feature: string) => rpc ? rpc.features.includes(feature) : several
  return { discussions: has('discussions'), tasks: rpc ? attentionSummaryMode(rpc) === 'complete' : (several || squads !== undefined) && complete, profiles: has('agent-profiles'), homes: has('agent-home') }
}

export type ListRows = { items: ListItem[]; projects: string[]; latestRuns: ReadonlyMap<string, SquadRun> }

// Every row a host may show, and its projects, oldest first: the first conversation in one stands for
// when it was added.
// A task's chat is listed as the task's row; a routine's conversation is reached from the
// routine's history; a group chat member's from the group chat. A delegated agent's is listed
// only where it explains itself (visibleItems).
export function listRows(state: ListState, several: boolean): ListRows {
  const { conversations, discussions, tasks, squadRuns, pullRequests } = state
  const offers = listFeatures(state, several)
  const latestRuns = new Map<string, SquadRun>()
  for (const run of Object.values(squadRuns)) {
    const previous = latestRuns.get(run.taskId)
    if (!previous || previous.createdAt < run.createdAt) latestRuns.set(run.taskId, run)
  }
  const pullOf = (owner: string, conversation: Conversation) => pullRequests[owner] && pullRequestLine(pullRequests[owner], conversation)
  const items = [
    ...Object.values(conversations).filter((conversation) => listCandidate(conversation, conversations[conversation.parentConversationId ?? ''])).map((conversation) => conversationItem(conversation, pullOf(conversation.id, conversation))),
    ...(offers.discussions ? Object.values(discussions).map(discussionItem) : []),
    ...(offers.tasks ? Object.values(tasks).flatMap((task) => {
      const conversation = task.conversationId ? conversations[task.conversationId] : undefined
      if (!conversation) return []
      const run = latestRuns.get(task.id)
      const status = state.squads ? sidebarTeamStatus({ squads: state.squads, conversations }, task, run) : teamStatus(task, run, conversations)
      return [taskItem(task, conversation, status, pullOf(task.id, conversation))]
    }) : [])
  ]
  const projects = new Set(Object.values(conversations).toSorted((a, b) => a.createdAt - b.createdAt).flatMap((conversation) => conversationProject(conversation) ?? []))
  return { items, projects: [...projects], latestRuns }
}

// `current`: the open row, where it is on this host. `hits`: what this host answered to the search,
// null until it has. `openTodos`: conversations with open to-dos, when the host keeps them.
export type ListInput = { state: ListState; preferences: ListPreferences; rows: ListRows; current: string | null; hits: MessageHits | null; openTodos?: OpenTodos }
export type ListView = { by: GroupBy; sort: Preferences['conversationSort']; kinds: Kinds; showArchived: boolean; query: string; several: boolean; activityFirst?: boolean; groupedByProfile?: boolean }

export type AgentPart = PinnedAgentEntry & { host: HostKey; home: Conversation | null; families: LineageNode<ListItem>[] }
// A group's rows may be of several hosts; `host` is there for one that is a single host's, as a
// project is: the same path on two hosts is two projects. The same repository on several is one, whose
// `host`, key and project are its lead's (merged-projects.ts); `places` says where each has it.
export type HostGroup = ItemGroup & { hosts: readonly HostKey[]; host?: HostKey; places?: readonly ProjectPlace[] }
export type ListPart = {
  agents: AgentPart[]
  agentGroups: AgentGroupSection[]
  teams: SidebarTeam[]
  discussions: Discussion[]
  groups: HostGroup[]
  scopes: ReadonlyMap<string, string[]>
  // Its projects' saved order, pinned and not.
  projectOrder: readonly string[]
  archived: ListItem[]
  // Each row's priority while the activity option is on for an automatic sort.
  priorities?: ItemPriorities
  // How many rows there are at all, those in the groups, and those put away.
  held: number
  grouped: number
  teamRows: number
  putAway: number
  archivedRows: number
}

export function arrangePart({ state, preferences, rows, current, hits, openTodos = {} }: ListInput, host: HostKey, { by, sort: savedSort, kinds, showArchived, query, several, activityFirst = false, groupedByProfile }: ListView): ListPart {
  const sort = savedSort === 'manual' ? 'recent' : savedSort
  const searching = query !== ''
  const manual = savedSort === 'manual' && !searching
  const offers = listFeatures(state, several)
  const namedTeams = state.squads && (kinds === 'all' || kinds === 'tasks')
    ? sidebarTeams({ ...state, squads: state.squads }, offers.tasks ? rows.latestRuns : new Map(), query, sort, hits) : []
  const manualRows = manual ? preferences.conversationSidebarOrder.rows : null
  const teams = manualRows ? applySidebarOrder(namedTeams, manualRows[TEAM_ORDER_SCOPE] ?? [], ({ squad }) => squad.id, 'first') : namedTeams
  const teamHomes = new Set(teams.flatMap(({ home }) => home ? [home.id] : []))
  const teamTasks = new Set(teams.flatMap(({ tasks }) => tasks.map(({ id }) => id)))
  const teamRows = teamTasks.size + teamHomes.size
  const inTeams = (item: ListItem) => teamHomes.has(item.id) || teamTasks.has(item.id)
  const free = rows.items.filter((item) => {
    if (!itemShown(item, kinds)) return false
    if (!state.squads || !offers.tasks || searching || item.kind !== 'task') return true
    const run = rows.latestRuns.get(item.id)
    return !(run?.state === 'paused' && state.squads[run.squad.id]?.archivedAt === null && isCurrentTeamRun(item.task, run))
  })
  const priorities = activityFirst && savedSort !== 'manual' ? itemPriorities(free, openTodos) : undefined
  const groupedProfiles = groupedByProfile && offers.profiles ? Object.values(state.agentProfiles)
    .filter((profile) => profile.archivedAt === null)
    .sort((a, b) => b.updatedAt - a.updatedAt) : []
  const needle = query.toLowerCase()
  const named = new Set(searching ? groupedProfiles.filter((profile) => profile.name.toLowerCase().includes(needle)).map((profile) => profile.id) : [])
  const messageMatch = (item: ListItem) => hits?.get(itemConversation(item)?.id ?? '')?.snippet !== undefined
  const found = (item: ListItem) => itemMatches(item, query) || named.has(itemAgent(item) ?? '') || messageMatch(item)
  // Pinned agents head the list, each with all that runs as it; the groups hold the rest.
  const profiles = offers.profiles && !groupedByProfile
    ? pinnedAgents(preferences.pinnedAgentIds, state.agentProfiles).filter((profile) => !teamHomes.has(profile.homeConversationId ?? '')) : []
  const homes = new Map(profiles.flatMap((profile) => {
    const home = offers.homes ? agentHome(profile, state.conversations) : null
    return home ? [[profile.id, home] as const] : []
  }))
  // Pinned group chats have a section of their own, under the agents.
  const pinned = arrangePinnedDiscussions(teamRows ? free.filter((item) => !inTeams(item)) : free, { sort, query, found, priorities })
  const arranged = arrangePinnedAgents(pinned.rest, { agents: profiles, homes, sort, kinds, showArchived, query, found, priorities })
  // Archived ones are out of the list unless asked for in the view menu, then in a group of their
  // own at the end; a search finds them either way.
  const all = arranged.rest.filter((item) => !itemArchived(item))
  const archivedAll = arranged.rest.filter(itemArchived)
  const match = searching ? found : null
  const grouped = groupedProfiles.length > 0 ? arrangeAgentGroups(all, groupedProfiles, state.agentGroups, {
    kinds, sort, match, named, priorities, order: manualRows,
    homeConversations: offers.homes ? state.conversations : null
  }) : { sections: [], rest: all }
  // Keep Teams parents available for lineage so their ordinary delegated chats can still qualify for Other chats.
  const candidates = teamRows ? [...grouped.rest, ...free.filter(inTeams)] : grouped.rest
  const shown = visibleItems(candidates, { by, selected: current, match })
  const visible = teamRows ? shown.filter((item) => !inTeams(item)) : shown
  const arrangedGroups = arrangeItems(visible, by === 'host' ? 'none' : by, sort, { flat: searching, pinnedProjects: preferences.pinnedProjects, priorities })
  const mapped = arrangedGroups.map((group): HostGroup => by === 'host' && group.key === 'all'
    ? { ...group, key: `host:${host}`, label: hostName(host), hosts: [host], host }
    : { ...group, hosts: [host], ...(group.project ? { host } : {}) })
  const { groups, scopes } = manual ? orderSidebarGroups(mapped, preferences.conversationSidebarOrder, by) : { groups: mapped, scopes: new Map<string, string[]>() }
  if (manual) {
    if (teams.length) scopes.set(TEAM_ORDER_SCOPE, teams.map(({ squad }) => squad.id))
    const configured = grouped.sections.filter(({ id }) => id !== UNGROUPED)
    if (configured.length) scopes.set(AGENT_GROUP_ORDER_SCOPE, configured.map(({ id }) => id))
    for (const section of grouped.sections) {
      for (const { profile, items } of section.items) scopes.set(agentGroupRowScope(profile.id), items.map((item) => item.id))
    }
  }
  return {
    // A delegated member under a pinned agent shows as it would in a project's group.
    agents: arranged.agents.map((entry) => {
      const items = searching ? entry.items : pinnedAgentRows(entry.items, current)
      return { profile: entry.profile, items, host, home: homes.get(entry.profile.id) ?? null, families: pinnedAgentFamilies(items, { sort, searching, priorities }) }
    }),
    agentGroups: grouped.sections,
    teams,
    discussions: pinned.discussions,
    groups,
    scopes,
    projectOrder: preferences.conversationSidebarOrder.projects,
    archived: searching ? archivedAll.filter(found) : showArchived ? archivedAll : [],
    ...(priorities ? { priorities } : {}),
    held: free.length,
    grouped: visible.length,
    teamRows,
    putAway: archivedAll.length,
    archivedRows: free.filter(itemArchived).length
  }
}

// 已置顶 heads the list whichever way the rest run, followed by pinned projects in their saved pin
// order when grouped by project; the rest go by priority as a single host's do.
const listOrder = (by: GroupBy) => compareGroups(by === 'host' ? 'none' : by)

// One project's groups on several hosts as one. By hand, each host's rows keep the order they were
// dragged into, one host after another.
function mergedProject(groups: readonly HostGroup[], places: readonly ProjectPlace[], { byHand, nest, sort, priorities }: { byHand: boolean; nest: boolean; sort: 'recent' | 'created' | 'title'; priorities?: ItemPriorities }): HostGroup | undefined {
  const here = places.filter(({ host }) => groups.some((group) => group.host === host))
  const ordered = here.flatMap(({ host }) => groups.find((group) => group.host === host) ?? [])
  const [lead] = ordered
  if (!lead) return
  const items = byHand ? ordered.flatMap((group) => group.items) : [...inOrder(ordered.map((group) => group.items), compareItems(sort, priorities))]
  const families = byHand ? ordered.flatMap((group) => group.families) : itemFamilies(items, { nest, sort, priorities })
  const pinnedGroup = ordered.find((group) => group.pinned)
  const pinned = pinnedGroup ? { pinned: true as const, ...(pinnedGroup.pinnedRank !== undefined ? { pinnedRank: pinnedGroup.pinnedRank } : {}) } : {}
  return { ...lead, ...pinned, label: placesName(here), items, families, priority: groupPriority(items, priorities), hosts: here.map(({ host }) => host), places: here }
}

// The groups of every host as one list's. A project is its host's own, unless `projects` has it on
// several; a group that says the same of each host's rows, as a month or 无项目 does, holds them all, in
// the list's order.
export function mergeGroups(parts: readonly ListPart[], { by, sort: savedSort, query }: Pick<ListView, 'by' | 'sort' | 'query'>, projects: MergedProjects = APART): readonly HostGroup[] {
  const [first] = parts
  if (parts.length <= 1) return first?.groups ?? []
  const sort = savedSort === 'manual' ? 'recent' : savedSort
  const priorities = mergePriorities(parts.map((part) => part.priorities))
  const compare = compareItems(sort, priorities)
  const same = new Map<string, HostGroup[]>()
  for (const group of parts.flatMap((part) => part.groups)) {
    const key = group.host ? group.project ? `project:${projects.id(group.host, group.project)}` : `${group.host}\n${group.key}` : group.key
    same.set(key, [...same.get(key) ?? [], group])
  }
  const manual = savedSort === 'manual' && query === ''
  const byHand = by === 'project' && manual
  const merged = [...same.values()].flatMap((groups): HostGroup[] => {
    const [group] = groups
    if (!group || groups.length === 1) return group ? [group] : []
    if (group.host && group.project) {
      return [mergedProject(groups, projects.places(group.host, group.project), { byHand, nest: query === '', sort, priorities }) ?? group]
    }
    const items = manual ? groups.flatMap((each) => each.items) : [...inOrder(groups.map((each) => each.items), compare)]
    const families = manual ? groups.flatMap((each) => each.families) : itemFamilies(items, { nest: by === 'project' && group.key !== 'pinned' && query === '', sort, priorities })
    return [{ ...group, items, hosts: groups.flatMap((each) => each.hosts), families, priority: groupPriority(items, priorities) }]
  })
  // By hand, each host's projects keep the order they were dragged into, one host after another, and a
  // merged one its place among its lead's; the computers themselves stand in the order they were
  // connected. Any other group is every computer's, so none's order of them holds.
  if (by === 'host' || (by === 'project' && savedSort === 'manual')) {
    // A project pinned only on another computer is among the pinned here, so each host's saved order
    // is taken over its pinned and other projects alike.
    const placed = parts.flatMap((part) => byHand ? applySidebarOrder(part.groups, part.projectOrder, (group) => group.key, unsavedGroups(by)) : part.groups)
    const places = new Map(placed.map((group, index) => [`${group.host}\n${group.key}`, index]))
    const place = (group: HostGroup) => group.host ? places.get(`${group.host}\n${group.key}`) ?? 0 : 0
    return merged.toSorted((a, b) =>
      Number(b.key === 'pinned') - Number(a.key === 'pinned')
      || a.rank - b.rank
      || Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      || (a.host && b.host ? place(a) - place(b) : 0))
  }
  return merged.toSorted(listOrder(by))
}

// The projects a host's own is dragged or stepped among, as the list shows them: one listed under its
// lead on another computer has no place here, and one pinned on any computer is among the pinned.
export const mergedProjectOrder = (groups: readonly HostGroup[], host: HostKey, scope: ProjectOrderScope): string[] =>
  groups.filter((group) => group.host === host && group.project && Boolean(group.pinned) === (scope === PINNED_PROJECT_ORDER_SCOPE)).map((group) => group.key)
