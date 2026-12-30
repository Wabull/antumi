import { describe, expect, it } from 'vitest'
import { AgentGroup, AgentProfile, Conversation, Task } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { agentGroupRowScope } from './conversation-agent-groups'
import { arrangePart, headerOrderId, headerReorderHostNames, headerReorderLabels, listRows, mergedProjectOrder, mergeGroups, type ListPreferences, type ListState, type ListView } from './conversation-list-hosts'
import { tellHostLinks } from './host-links'
import { setLanguage, setLocale } from './i18n'
import { mergeProjects } from './merged-projects'
import type { MessageHits } from './message-hits'
import { AGENT_GROUP_ORDER_SCOPE, moveSidebarItem, PINNED_PROJECT_ORDER_SCOPE, PROJECT_ORDER_SCOPE, sidebarKeyboardMove, TEAM_ORDER_SCOPE } from './sidebar-order'

const HOST_A: HostKey = 'local'
const HOST_B: HostKey = 'ssh:box'

const key = (id: number) => `${String(id).padStart(8, '0')}-0000-4000-8000-000000000000`
const chat = (id: number, project: string, patch: Partial<Conversation> = {}) => Conversation.parse({
  id: key(id),
  title: `会话 ${id}`,
  titleLocked: false,
  agent: 'claude',
  workspacePath: project,
  projectPaths: [project],
  managedWorkspace: false,
  sessionId: null,
  createdAt: id,
  updatedAt: id,
  ...patch
})

const stateOf = (conversations: Conversation[]): ListState => ({
  conversations: Object.fromEntries(conversations.map((conversation) => [conversation.id, conversation])),
  discussions: {},
  tasks: {},
  squadRuns: {},
  pullRequests: {},
  agentProfiles: {},
  agentGroups: [],
  rpc: null,
  complete: true
})

const prefs = (patch: Partial<ListPreferences> = {}): ListPreferences => ({
  pinnedAgentIds: [],
  pinnedProjects: [],
  conversationSidebarOrder: { projects: [], rows: {}, children: {} },
  projectNames: {},
  ...patch
})

it('reserves existing nicknames when a reorder grip needs a distinct host label', () => {
  const peer = 'ssh:peer'
  const spare = 'ssh:spare'
  setLocale('en')
  tellHostLinks([
    { key: HOST_B, name: 'This computer', state: 'up' },
    { key: peer, name: 'box over SSH', state: 'up' },
    { key: spare, name: 'box over SSH · 2', state: 'up' }
  ])
  try {
    expect([...headerReorderHostNames([HOST_A, HOST_B, peer, spare])]).toEqual([
      [HOST_A, 'This computer'], [HOST_B, 'box over SSH · 3'], [peer, 'box over SSH'], [spare, 'box over SSH · 2']
    ])
  } finally {
    tellHostLinks([])
  }
})

it('distinguishes full Team grip names while keeping lead and host context', () => {
  setLocale('en')
  const hosts = new Map([[HOST_A, 'This computer'], [HOST_B, 'East (Amber) · This computer']])
  const labels = headerReorderLabels([
    { host: HOST_A, id: key(1), name: 'Delivery · East (Amber)' },
    { host: HOST_A, id: key(2), name: 'Delivery · East (Jade)' },
    { host: HOST_B, id: key(1), name: 'Delivery' }
  ], TEAM_ORDER_SCOPE, hosts)
  expect([...labels.values()]).toEqual([
    'Reorder Delivery · East (Amber) · This computer (This computer, Team 1)',
    'Reorder Delivery · East (Jade) · This computer',
    'Reorder Delivery · East (Amber) · This computer (box over SSH, Team 2)'
  ])
})

it('reserves full group grip names after collapsing Chromium whitespace', () => {
  setLocale('en')
  const peer: HostKey = 'ssh:peer'
  const hosts = new Map([[HOST_A, 'This computer'], [HOST_B, 'East · This computer'], [peer, 'This computer (This computer, Agent Group 1)']])
  const scope = AGENT_GROUP_ORDER_SCOPE
  const headers = [
    { host: HOST_A, id: key(1), name: 'Delivery · East' },
    { host: HOST_A, id: key(2), name: 'Delivery ·\t East' },
    { host: HOST_B, id: key(1), name: 'Delivery' },
    { host: peer, id: key(1), name: 'Delivery · East' },
    { host: HOST_A, id: key(3), name: 'Delivery ·\u00a0East' }
  ]
  const labels = headerReorderLabels(headers, scope, hosts)
  expect(labels).toEqual(new Map([
    [headerOrderId(HOST_A, scope, key(1)), 'Reorder Delivery · East · This computer (This computer, Agent Group 2)'],
    [headerOrderId(HOST_A, scope, key(2)), 'Reorder Delivery · East · This computer (This computer, Agent Group 3)'],
    [headerOrderId(HOST_B, scope, key(1)), 'Reorder Delivery · East · This computer (box over SSH, Agent Group 4)'],
    [headerOrderId(peer, scope, key(1)), 'Reorder Delivery · East · This computer (This computer, Agent Group 1)'],
    [headerOrderId(HOST_A, scope, key(3)), 'Reorder Delivery ·\u00a0East · This computer']
  ]))
  expect(headerReorderLabels(headers.toReversed(), scope, hosts)).toEqual(labels)
})

it.each([
  { locale: 'pt-BR', team: 'Reordenar Delivery (Este computador, Equipe 1)', group: 'Reordenar Delivery (Este computador, Grupo de agentes 1)' },
  { locale: 'zh-CN', team: '调整Delivery的顺序（本机，团队 1）', group: '调整Delivery的顺序（本机，智能体分组 1）' }
])('localizes fallback context in $locale', async ({ locale, team, group }) => {
  await setLanguage(locale)
  try {
    const headers = [{ host: HOST_A, id: key(1), name: 'Delivery' }, { host: HOST_A, id: key(2), name: 'Delivery' }]
    expect(headerReorderLabels(headers, TEAM_ORDER_SCOPE, null).get(headerOrderId(HOST_A, TEAM_ORDER_SCOPE, key(1)))).toBe(team)
    expect(headerReorderLabels(headers, AGENT_GROUP_ORDER_SCOPE, null).get(headerOrderId(HOST_A, AGENT_GROUP_ORDER_SCOPE, key(1)))).toBe(group)
  } finally {
    setLocale('en')
  }
})

describe('Agent groups', () => {
  const group = (id: number, name: string) => AgentGroup.parse({ id: key(id), name, createdAt: id, updatedAt: id })
  const later = group(90, 'Review 10')
  const earlier = group(91, 'Review 2')
  const profile = (id: number, name: string, groupId: string | null, archivedAt: number | null = null) => AgentProfile.parse({
    id: key(id), name, groupId, archivedAt, agent: 'claude', capability: 'develop', createdAt: id, updatedAt: id
  })
  const active = profile(81, 'Scout', later.id)
  const empty = profile(82, 'Echo', earlier.id)
  const ungrouped = profile(83, 'Lark', key(92))
  const retired = profile(84, 'Past reviewer', earlier.id, 1)
  const namedChat = chat(1, '/code/app', { title: 'Review bundle', profile: active })
  const otherChat = chat(2, '/code/doc', { title: 'Review API', profile: active, parentConversationId: key(1) })
  const pinned = chat(3, '/code/app', { title: 'Checklist', profile: active, pinnedAt: 3 })
  const archive = chat(4, '/code/app', { title: 'Past release', profile: active, archivedAt: 4 })
  const orphan = chat(5, '/code/app')
  const retiredChat = chat(6, '/code/app', { profile: retired })
  const taskChat = chat(7, '/code/app', { taskId: key(40) })
  const task = Task.parse({
    id: key(40), title: 'Check translation', details: '', status: 'running', repos: [], dependsOn: [], agent: 'claude',
    conversationId: taskChat.id, profileId: active.id, createdAt: 40, updatedAt: 40
  })
  const state: ListState = {
    ...stateOf([namedChat, otherChat, pinned, archive, orphan, retiredChat, taskChat]),
    tasks: { [task.id]: task }, agentGroups: [later, earlier],
    agentProfiles: Object.fromEntries([active, empty, ungrouped, retired].map((each) => [each.id, each]))
  }
  const arranged = (view: Partial<ListView> = {}, updated = state, preferences = prefs({ pinnedAgentIds: [active.id] }), hits: MessageHits | null = null, host: HostKey = HOST_A) => {
    setLocale('en')
    return arrangePart({ state: updated, preferences, rows: listRows(updated, true), current: null, hits }, host, {
      by: 'none', sort: 'created', kinds: 'all', showArchived: false, query: '', several: true, groupedByProfile: true, ...view
    })
  }
  const grouped = (part: ReturnType<typeof arranged>) => part.agentGroups.map(({ label, items }) => [label, items.map(({ profile, items }) => [profile.name, items.map((item) => item.id)])])

  it('uses saved groups and displays each active agent once, including profiles with no rows', () => {
    const part = arranged()
    expect(grouped(part)).toEqual([
      ['Review 2', [['Echo', []]]],
      ['Review 10', [['Scout', [task.id, otherChat.id, namedChat.id]]]],
      ['Ungrouped', [['Lark', []]]]
    ])
    expect(part.agents).toEqual([])
    expect(part.groups.map(({ key, items }) => [key, items.map((item) => item.id)])).toEqual([
      ['pinned', [pinned.id]], ['all', [retiredChat.id, orphan.id]]
    ])
    expect(part.archived).toEqual([])
    expect(arranged({ showArchived: true }).archived.map((item) => item.id)).toEqual([archive.id])
    expect(arranged({ groupedByProfile: false }).agents.map(({ profile }) => profile.id)).toEqual([active.id])
  })

  it('keeps chat-kind filters and discovers a bot or its chat through search', () => {
    expect(grouped(arranged({ kinds: 'tasks' }))).toEqual([['Review 10', [['Scout', [task.id]]]]])
    expect(grouped(arranged({ kinds: 'discussions' }))).toEqual([])
    expect(grouped(arranged({ query: 'Echo' }))).toEqual([['Review 2', [['Echo', []]]]])
    expect(grouped(arranged({ query: 'bundle' }))).toEqual([['Review 10', [['Scout', [namedChat.id]]]]])
    const hits: MessageHits = new Map([[otherChat.id, { conversationId: otherChat.id, snippet: 'Found this phrase' }]])
    expect(grouped(arranged({ query: 'phrase' }, state, prefs(), hits))).toEqual([['Review 10', [['Scout', [otherChat.id]]]]])
    expect(arranged({ query: 'past release' }).archived.map((item) => item.id)).toEqual([archive.id])
  })

  it('represents the saved Home once and keeps pinned side chats in Pinned', () => {
    const home = chat(8, '/code/app', { title: 'Morning briefing', profile: active, pinnedAt: 8 })
    const saved = { ...active, homeConversationId: home.id }
    const updated: ListState = { ...state, conversations: { ...state.conversations, [home.id]: home }, agentProfiles: { ...state.agentProfiles, [active.id]: saved } }
    const part = arranged({}, updated)
    expect(part.agentGroups.flatMap((section) => section.items).find(({ profile }) => profile.id === active.id)?.home).toEqual(home)
    expect(grouped(part)).toEqual(grouped(arranged()))
    expect(part.groups.map(({ key, items }) => [key, items.map((item) => item.id)])).toEqual([
      ['pinned', [pinned.id]], ['all', [retiredChat.id, orphan.id]]
    ])
    expect(grouped(arranged({ query: 'briefing' }, updated))).toEqual([['Review 10', [['Scout', []]]]])
    const hits: MessageHits = new Map([[home.id, { conversationId: home.id, snippet: 'Status from Home' }]])
    expect(grouped(arranged({ query: 'status from' }, updated, prefs(), hits))).toEqual([['Review 10', [['Scout', []]]]])
    expect(grouped(arranged({ kinds: 'tasks' }, updated))).toEqual([['Review 10', [['Scout', [task.id]]]]])
    expect(grouped(arranged({ kinds: 'discussions' }, updated))).toEqual([])
  })

  it('counts from zero with Home alone and resolves the same profile on each host independently', () => {
    const homeA = chat(8, '/a', { profile: active })
    const homeB = chat(9, '/b', { profile: active })
    const on = (home: Conversation, conversations: Conversation[]): ListState => ({
      ...stateOf(conversations), agentProfiles: { [active.id]: { ...active, homeConversationId: home.id } }
    })
    const [local] = arranged({}, on(homeA, [homeA])).agentGroups.flatMap((section) => section.items)
    const [remote] = arranged({}, on(homeB, [homeB, otherChat]), prefs(), null, HOST_B).agentGroups.flatMap((section) => section.items)
    expect(local).toMatchObject({ home: { id: homeA.id }, items: [] })
    expect(remote?.home?.id).toBe(homeB.id)
    expect(remote?.items.map((item) => item.id)).toEqual([otherChat.id])
    const [missing] = arranged({}, on(homeB, [homeA]), prefs(), null, HOST_B).agentGroups.flatMap((section) => section.items)
    expect(missing?.home).toBeNull()
    expect(missing?.items.map((item) => item.id)).toEqual([homeA.id])
  })

  it('uses current membership even when the chats have an older profile snapshot', () => {
    const moved = { ...state, agentProfiles: { ...state.agentProfiles, [active.id]: { ...active, groupId: earlier.id } } }
    expect(grouped(arranged({}, moved))).toEqual([
      ['Review 2', [['Echo', []], ['Scout', [task.id, otherChat.id, namedChat.id]]]],
      ['Ungrouped', [['Lark', []]]]
    ])
    expect(arranged({}, { ...moved, agentGroups: [] }).agentGroups.map(({ label, items }) => [label, items.length])).toEqual([['Ungrouped', 3]])
  })

  it('uses the selected sort and scopes manual order to the saved profile', () => {
    const scope = agentGroupRowScope(active.id)
    const order = prefs({ conversationSidebarOrder: { projects: [], rows: { [scope]: [namedChat.id, otherChat.id, task.id] }, children: {} } })
    const part = arranged({ sort: 'manual' }, state, order)
    expect(part.scopes.get(scope)).toEqual([namedChat.id, otherChat.id, task.id])
    expect(grouped(part)[1]).toEqual(['Review 10', [['Scout', [namedChat.id, otherChat.id, task.id]]]])
    expect(grouped(arranged({ sort: 'title' }))[1]).toEqual(['Review 10', [['Scout', [task.id, otherChat.id, namedChat.id]]]])
  })

  it('orders configured headers for the current host and leaves Ungrouped last', () => {
    const order = prefs({ conversationSidebarOrder: { projects: [], rows: {
      [AGENT_GROUP_ORDER_SCOPE]: [later.id, earlier.id], [TEAM_ORDER_SCOPE]: [earlier.id, later.id]
    }, children: {} } })
    const manual = arranged({ sort: 'manual' }, state, order)
    const headers = (part: ReturnType<typeof arranged>) => part.agentGroups.map(({ label, tone }) => [label, tone])
    expect(manual.scopes.get(AGENT_GROUP_ORDER_SCOPE)).toEqual([later.id, earlier.id])
    expect(headers(manual)).toEqual([['Review 10', 1], ['Review 2', 0], ['Ungrouped', undefined]])
    expect(headers(arranged({ sort: 'title' }, state, order))).toEqual([['Review 2', 0], ['Review 10', 1], ['Ungrouped', undefined]])
    const remote = { ...state, agentGroups: [...state.agentGroups, group(93, 'Empty group')] }
    expect(headers(arranged({ sort: 'manual' }, remote, prefs(), null, HOST_B))).toEqual([['Review 2', 1], ['Review 10', 2], ['Ungrouped', undefined]])
    const search = arranged({ sort: 'manual', query: 'bundle' }, state, order)
    expect(search.scopes.has(AGENT_GROUP_ORDER_SCOPE)).toBe(false)
    expect(headers(search)).toEqual([['Review 10', 1]])
    expect(manual.groups.flatMap(({ items }) => items.map(({ id }) => id))).toContain(orphan.id)
  })

  it('uses a stable, bounded sample of actual members even when search hides some of them', () => {
    const members = [profile(89, 'Bird', later.id), profile(88, 'Finch', later.id), profile(87, 'Wren', later.id)]
    const withMembers = { ...state, agentProfiles: { ...state.agentProfiles, ...Object.fromEntries(members.map((member) => [member.id, member])) } }
    const sample = (part: ReturnType<typeof arranged>) => part.agentGroups.find(({ id }) => id === later.id)?.avatars.map(({ name }) => name)
    expect(sample(arranged({}, withMembers))).toEqual(['Scout', 'Wren', 'Finch'])
    expect(sample(arranged({ query: 'Bird' }, withMembers))).toEqual(['Scout', 'Wren', 'Finch'])
    expect(arranged().agentGroups.find(({ id }) => id === earlier.id)?.avatars.map(({ name }) => name)).toEqual(['Echo'])
  })
})

describe('multi-host manual project order', () => {
  it('builds pinned and regular project scopes from merged pinned state', () => {
    const view = { by: 'project' as const, sort: 'manual' as const, kinds: 'all' as const, showArchived: false, query: '', several: true }
    const stateA = stateOf([chat(1, '/a/app'), chat(2, '/a/docs')])
    const stateB = stateOf([chat(3, '/b/app')])
    const partA = arrangePart({ state: stateA, preferences: prefs({ pinnedProjects: ['/a/docs'] }), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, view)
    const partB = arrangePart({ state: stateB, preferences: prefs({ pinnedProjects: ['/b/app'] }), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, view)

    const projects = mergeProjects([
      { host: HOST_A, value: { '/a/app': 'repo:app', '/a/docs': 'repo:docs' } },
      { host: HOST_B, value: { '/b/app': 'repo:app' } }
    ])
    const groups = mergeGroups([partA, partB], view, projects)
    const pinnedScope = mergedProjectOrder(groups, HOST_A, PINNED_PROJECT_ORDER_SCOPE)

    expect(pinnedScope).toEqual(['project:/a/docs', 'project:/a/app'])
    expect(mergedProjectOrder(groups, HOST_A, PROJECT_ORDER_SCOPE)).toEqual([])
    const move = sidebarKeyboardMove(pinnedScope, 'project:/a/app', -1)
    expect(move).toEqual({ target: 'project:/a/docs', edge: 'before', revealThrough: 1 })
    const saved = moveSidebarItem([], pinnedScope, 'project:/a/app', 'project:/a/docs', 'before', 'last')
    expect(saved).toEqual(['project:/a/app', 'project:/a/docs'])

    // After saving the moved order on the lead host, merging respects that order even though
    // /a/app is only pinned on the second host.
    const nextPartA = arrangePart({
      state: stateA,
      preferences: prefs({ pinnedProjects: ['/a/docs'], conversationSidebarOrder: { projects: saved ?? [], rows: {}, children: {} } }),
      rows: listRows(stateA, true),
      current: null,
      hits: null
    }, HOST_A, view)
    const nextGroups = mergeGroups([nextPartA, partB], view, projects)
    expect(mergedProjectOrder(nextGroups, HOST_A, PINNED_PROJECT_ORDER_SCOPE)).toEqual(['project:/a/app', 'project:/a/docs'])
  })

  it('leaves the order set by hand out of a search, as the list of one computer does', () => {
    const view = { by: 'project' as const, sort: 'manual' as const, kinds: 'all' as const, showArchived: false, query: '会话', several: true }
    const stateA = stateOf([chat(1, '/a/app'), chat(2, '/a/docs')])
    const stateB = stateOf([chat(3, '/b/other')])
    const part = (state: ListState, host: HostKey, projects: string[]) =>
      arrangePart({ state, preferences: prefs({ conversationSidebarOrder: { projects, rows: {}, children: {} } }), rows: listRows(state, true), current: null, hits: null }, host, view)
    const partA = part(stateA, HOST_A, ['project:/a/docs', 'project:/a/app'])
    const keys = (parts: ReturnType<typeof part>[]) => mergeGroups(parts, view).filter(({ host }) => host === HOST_A).map(({ key }) => key)
    expect(keys([partA, part(stateB, HOST_B, [])])).toEqual(keys([partA]))
  })
})

describe('multi-host pinned project order', () => {
  const view = { by: 'project' as const, sort: 'recent' as const, kinds: 'all' as const, showArchived: false, query: '', several: true }
  const part = (host: HostKey, projects: string[], pinned: string[], firstId = 1) => {
    const state = stateOf(projects.map((project, index) => chat(firstId + index, project)))
    return arrangePart({ state, preferences: prefs({ pinnedProjects: pinned }), rows: listRows(state, true), current: null, hits: null }, host, view)
  }

  it('keeps the original pinned project order when another empty host is added', () => {
    const stateA = stateOf([chat(1, '/code/alpha'), chat(2, '/code/zeta'), chat(3, '/code/beta')])
    const emptyB = stateOf([])
    const partA = arrangePart({ state: stateA, preferences: prefs({ pinnedProjects: ['/code/zeta', '/code/alpha'] }), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, view)
    const partB = arrangePart({ state: emptyB, preferences: prefs(), rows: listRows(emptyB, true), current: null, hits: null }, HOST_B, view)

    const single = mergeGroups([partA], view).map((group) => group.project)
    const multi = mergeGroups([partA, partB], view).map((group) => group.project)

    expect(single).toEqual(['/code/zeta', '/code/alpha', '/code/beta'])
    expect(multi).toEqual(['/code/zeta', '/code/alpha', '/code/beta'])
  })

  it('keeps each host\'s own pin order when several hosts have pinned projects', () => {
    const groups = mergeGroups([
      part(HOST_A, ['/code/alpha', '/code/zeta', '/code/beta'], ['/code/zeta', '/code/alpha']),
      part(HOST_B, ['/srv/able', '/srv/yard'], ['/srv/yard', '/srv/able'], 11)
    ], view).map((group) => group.project)

    expect(groups).toEqual(['/srv/yard', '/code/zeta', '/srv/able', '/code/alpha', '/code/beta'])
  })

  it('places a repository on several hosts by the pin of the host that pinned it', () => {
    const projects = mergeProjects([
      { host: HOST_A, value: { '/code/alpha': 'repo' } },
      { host: HOST_B, value: { '/srv/alpha': 'repo' } }
    ])
    const groups = mergeGroups([
      part(HOST_A, ['/code/alpha', '/code/beta'], []),
      part(HOST_B, ['/srv/alpha', '/srv/zeta'], ['/srv/zeta', '/srv/alpha'], 11)
    ], view, projects)

    expect(groups.map((group) => [group.project, group.pinned])).toEqual([['/srv/zeta', true], ['/code/alpha', true], ['/code/beta', undefined]])
  })
})

describe('activity priority across hosts', () => {
  const view = { by: 'project' as const, sort: 'title' as const, kinds: 'all' as const, showArchived: false, query: '', several: true, activityFirst: true }

  it('ranks a merged project by the activities of all its rows when the option is on', () => {
    const alpha = chat(1, '/a/alpha')
    const zetaA = chat(2, '/z/zeta')
    const zetaB = chat(3, '/z/zeta', { sessionId: 's', chat: { turn: 'running' } })
    const stateA = stateOf([alpha, zetaA])
    const stateB = stateOf([zetaB])
    const projects = mergeProjects([
      { host: HOST_A, value: { '/a/alpha': 'repo:alpha', '/z/zeta': 'repo:zeta' } },
      { host: HOST_B, value: { '/z/zeta': 'repo:zeta' } }
    ])
    const run = (options: typeof view) => mergeGroups([
      arrangePart({ state: stateA, preferences: prefs(), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, options),
      arrangePart({ state: stateB, preferences: prefs(), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, options)
    ], options, projects)
    const groups = run(view)
    expect(groups.map((group) => group.project)).toEqual(['/z/zeta', '/a/alpha'])
    expect(groups[0]?.priority).toBe(2)
    expect(run({ ...view, activityFirst: false }).map((group) => group.project)).toEqual(['/a/alpha', '/z/zeta'])
  })

  it('orders rows by activity inside merged groups without changing the group order', () => {
    const idle = chat(1, '/a/alpha')
    const active = chat(2, '/z/zeta', { sessionId: 's', chat: { turn: 'running' } })
    const stateA = stateOf([idle])
    const stateB = stateOf([active])
    const agentView = { ...view, by: 'agent' as const }
    const groups = mergeGroups([
      arrangePart({ state: stateA, preferences: prefs(), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, agentView),
      arrangePart({ state: stateB, preferences: prefs(), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, agentView)
    ], agentView)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.agent).toBe('claude')
    expect(groups[0]?.items.map((item) => item.id)).toEqual([active.id, idle.id])
    expect(groups[0]?.priority).toBe(2)
  })

  it('keeps the pinned group first when grouped by computer and another computer is active', () => {
    const pinned = chat(1, '/a/alpha', { pinnedAt: 1 })
    const active = chat(2, '/z/zeta', { sessionId: 's', chat: { turn: 'running' } })
    const stateA = stateOf([pinned])
    const stateB = stateOf([active])
    const hostView = { ...view, by: 'host' as const }
    const groups = mergeGroups([
      arrangePart({ state: stateA, preferences: prefs(), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, hostView),
      arrangePart({ state: stateB, preferences: prefs(), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, hostView)
    ], hostView)
    expect(groups[0]?.key).toBe('pinned')
    expect(groups[0]?.items.map((item) => item.id)).toEqual([pinned.id])
    expect(groups[1]?.host).toBe(HOST_B)
  })

  it('counts open to-dos only when the option is on and leaves manual order alone', () => {
    const viewOne = { ...view, several: false }
    const alpha = chat(1, '/a/alpha')
    const zeta = chat(2, '/z/zeta')
    const state = stateOf([alpha, zeta])
    const part = (options: typeof viewOne, openTodos?: Readonly<Record<string, true>>) =>
      arrangePart({ state, preferences: prefs(), rows: listRows(state, false), current: null, hits: null, ...(openTodos ? { openTodos } : {}) }, HOST_A, options)
    expect(part(viewOne).groups.map((group) => group.project)).toEqual(['/a/alpha', '/z/zeta'])
    expect(part(viewOne, { [zeta.id]: true }).groups.map((group) => group.project)).toEqual(['/z/zeta', '/a/alpha'])
    expect(part({ ...viewOne, activityFirst: false }, { [zeta.id]: true }).groups.map((group) => group.project)).toEqual(['/a/alpha', '/z/zeta'])

    const activeAlpha = chat(1, '/a/alpha', { sessionId: 's', chat: { turn: 'running' } })
    const idleZeta = chat(2, '/z/zeta')
    const manualState = stateOf([activeAlpha, idleZeta])
    const manual = { ...viewOne, sort: 'manual' as const, activityFirst: true }
    const order = { projects: ['project:/z/zeta', 'project:/a/alpha'], rows: {}, children: {} }
    const manualPart = arrangePart({ state: manualState, preferences: prefs({ conversationSidebarOrder: order }), rows: listRows(manualState, false), current: null, hits: null }, HOST_A, manual)
    expect(manualPart.groups.map((group) => group.project)).toEqual(['/z/zeta', '/a/alpha'])
  })
})
