import { useId, useState, type ReactNode } from 'react'
import { conversationAsking, forChannels, type ConversationSearchHit } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { UNGROUPED } from '../agent-groups'
import { openAgentHome } from '../agent-home'
import type { AgentGroupEntry, AgentGroupSection } from '../conversation-agent-groups'
import { foldGroup, useGroupFolds } from '../conversation-group-folds'
import { conversationItem, groupActivity, type GroupActivity } from '../conversation-list-items'
import { conversationGlyph, conversationState } from '../conversation-state'
import type { RowMark } from '../host-marks'
import { useHosts } from '../host-scope'
import type { CoreState } from '../host-store'
import { t } from '../i18n'
import type { HostMessageHits } from '../message-hits'
import { newAgentConversation } from '../pinned-agents'
import { AGENT_GROUP_ORDER_SCOPE } from '../sidebar-order'
import { MascotAvatar } from './AgentAvatar'
import { ConversationActivityBadge } from './ConversationGroupActivity'
import { ConversationSnippet, type SidebarHeaderSort } from './ConversationListRow'
import { Mark, spokenMark } from './HostMark'
import { ChevronDownIcon, PlusIcon } from './icons'

const unseenIds = (state: CoreState) => state.unseen
const agentKey = (host: HostKey, id: string) => `${host} ${id}`
type HostedSection = AgentGroupSection & { host: HostKey }

export function ConversationAgentGroups({ sections, query, hitsOf, current, markOf, interrupted, orderFor, rows }: {
  sections: readonly HostedSection[]
  query: string
  hitsOf: HostMessageHits['of']
  current: string | null
  markOf: (host: HostKey) => RowMark
  interrupted: (host: HostKey) => boolean
  orderFor: SidebarHeaderSort
  rows: (host: HostKey, entry: AgentGroupEntry) => ReactNode
}) {
  const [choices, setChoices] = useState(new Map<string, { expanded: boolean; current: string | null }>())
  const [searchFolds, setSearchFolds] = useState({ query, keys: new Set<string>() })
  if (searchFolds.query !== query) setSearchFolds({ query, keys: new Set() })
  const unseenByHost = new Map(useHosts(unseenIds).map(({ host, value }) => [host, value]))
  const foldedIn = useGroupFolds()
  return sections.map((group) => {
    const { host, id, label, items } = group
    const key = agentKey(host, id)
    const foldKey = `${AGENT_GROUP_ORDER_SCOPE}:${id}`
    const groupOpen = id === UNGROUPED || Boolean(query) || !foldedIn(foldKey, [host])
    const unseen = unseenByHost.get(host) ?? {}
    const mark = markOf(host)
    const offline = interrupted(host)
    const entries = groupOpen && items.map((entry) => {
      const { profile, home } = entry
      const key = agentKey(host, profile.id)
      const choice = choices.get(key)
      const selectedSideChat = entry.items.some((item) => item.id === current)
      const expanded = query ? searchFolds.query !== query || !searchFolds.keys.has(key) :
        choice?.expanded === true || (selectedSideChat && choice?.current !== current)
      const toggle = () => {
        if (!query) {
          setChoices((saved) => new Map(saved).set(key, { expanded: !expanded, current }))
          return
        }
        setSearchFolds(({ keys }) => {
          const next = new Set(keys)
          if (expanded) next.add(key)
          else next.delete(key)
          return { query, keys: next }
        })
      }
      const trailing = <>
        <Mark host={host} mark={mark} interrupted={offline} />
        {!expanded && <ConversationActivityBadge counts={groupActivity(entry.items, unseen)} />}
      </>
      return <AgentDisclosure key={key} host={host} entry={entry} active={home?.id === current} interrupted={offline}
        unread={Boolean(home && unseen[home.id])} hit={query && home ? hitsOf(host)?.get(home.id) : undefined} query={query}
        expanded={expanded} toggle={toggle} trailing={trailing}>
        {expanded && entry.items.length > 0 ? <ul className="agent-group-chats">{rows(host, entry)}</ul> : null}
      </AgentDisclosure>
    })
    const activity = groupOpen ? undefined : groupActivity(items.flatMap(({ home, items: chats }) => home ? [conversationItem(home), ...chats] : chats), unseen)
    return <section key={key} className="conversation-group agent-group-section" aria-label={label}>
      {id === UNGROUPED ? <>
        <h3 className="conversation-group-title">
          <span className="conversation-group-label" title={label}>{label}</span>
          <span className="count" title={t('ConversationList.agentCount', { count: items.length })}>{items.length}</span>
        </h3>
        <ul>{entries}</ul>
      </> : <AgentGroupFolder group={group} expanded={groupOpen}
        searching={Boolean(query)} toggle={() => foldGroup(foldKey, [host], groupOpen)} order={orderFor(host, id, label)}
        activity={activity} mark={mark} interrupted={offline}>
        {entries}
      </AgentGroupFolder>}
    </section>
  })
}

function AgentGroupFolder({ group: { host, label, tone, avatars, items }, expanded, searching, toggle, order, activity, mark, interrupted, children }: {
  group: HostedSection
  expanded: boolean
  searching: boolean
  toggle: () => void
  order: ReturnType<SidebarHeaderSort>
  activity: GroupActivity | undefined
  mark: RowMark
  interrupted: boolean
  children: ReactNode
}) {
  const body = useId()
  const count = t('ConversationList.agentCount', { count: items.length })
  const hasActivity = activity && Object.values(activity).some(Boolean)
  return <>
    <h3 className="conversation-group-title agent-group-folder" data-tone={tone} {...order?.drop}>
      {order?.handle}
      <button type="button" className="conversation-group-fold agent-group-folder-toggle" aria-expanded={expanded} aria-controls={body}
        aria-labelledby={`${body}-name`} aria-describedby={`${body}-details${hasActivity ? ` ${body}-activity` : ''}`}
        disabled={searching} onClick={toggle}>
        <span className="agent-group-avatars" aria-hidden="true">
          {avatars.map(({ id, avatar }) => <MascotAvatar key={id} id={id} avatar={avatar} />)}
        </span>
        <span className="conversation-group-label" id={`${body}-name`} title={label}>{label}</span>
        <Mark host={host} mark={mark} interrupted={interrupted} />
        <span className="count" aria-hidden="true" title={count}>{items.length}</span>
        {activity && <ConversationActivityBadge id={`${body}-activity`} counts={activity} />}
        <ChevronDownIcon />
      </button>
    </h3>
    <span id={`${body}-details`} className="visually-hidden">{count}{spokenMark(host, mark, interrupted)}</span>
    <ul id={body} hidden={!expanded}>{children}</ul>
  </>
}

function AgentDisclosure({ host, entry: { profile, home, homeSupported, items }, active, interrupted, unread, hit, query, expanded, toggle, trailing, children }: {
  host: HostKey
  entry: AgentGroupEntry
  active: boolean
  interrupted: boolean
  unread: boolean
  hit: ConversationSearchHit | undefined
  query: string
  expanded: boolean
  toggle: () => void
  trailing: ReactNode
  children: ReactNode
}) {
  const disclosure = useId()
  const count = t('ConversationList.agentChatCount', { count: items.length })
  const supportsSideChats = !forChannels(profile)
  const canOpenHome = supportsSideChats && homeSupported && (!interrupted || home !== null)
  const openLabel = canOpenHome ? t('ConversationList.openAgentHome', { name: profile.name }) : profile.name
  const foldLabel = t('ConversationList.agentSideChats', { name: profile.name })
  const state = home ? conversationState(home) : null
  const asking = home && conversationAsking(home)
  const glyph = home ? (asking ? 'awaiting' : conversationGlyph(home, unread)) : 'idle'
  const label = asking ? t('ChatWorking.waitingForYourAnswer') : state?.label
  const statusLabel = [glyph !== 'unseen' && label, unread && t('ConversationStatus.newActivity')].filter(Boolean).join(' · ')
  const describedBy = [statusLabel && `${disclosure}-status`, hit?.snippet && `${disclosure}-hit`].filter(Boolean).join(' ')
  return <li>
    <div className="agent-group-row">
      <button type="button" className="task-row conversation-row agent-group-agent-row" aria-label={openLabel} aria-current={active || undefined}
        aria-describedby={describedBy || undefined} title={openLabel} disabled={!canOpenHome}
        onClick={() => void openAgentHome(host, profile.id, hit ? { hit, query } : undefined)}>
        <span className="agent-status-mark" data-glyph={glyph} id={`${disclosure}-status`} role={home ? 'img' : undefined} aria-label={statusLabel || undefined}
          title={state?.detail ?? (statusLabel || undefined)}>
          <MascotAvatar id={profile.id} avatar={profile.avatar} />
          {glyph !== 'idle' && <span className="agent-status-ring" aria-hidden="true" />}
          {unread && glyph !== 'unseen' && <span className="agent-group-home-unread" aria-hidden="true" />}
        </span>
        <span className="task-row-title">{profile.name}</span>
        <span className="agent-group-agent-trailing">
          {trailing}
          <span className="count" aria-hidden="true" title={count}>{items.length}</span>
        </span>
        {hit?.snippet && <ConversationSnippet id={`${disclosure}-hit`} text={hit.snippet} query={query} />}
      </button>
      <button type="button" className="icon-button conversation-family-fold agent-group-toggle" data-expanded={expanded || undefined}
        aria-expanded={expanded} aria-controls={disclosure} aria-label={foldLabel} aria-describedby={`${disclosure}-count`}
        data-tooltip={foldLabel} onClick={toggle}><ChevronDownIcon /></button>
      <span id={`${disclosure}-count`} className="visually-hidden">{count}</span>
    </div>
    <div id={disclosure} hidden={!expanded}>
      {expanded && (children ?? (supportsSideChats
        ? <button type="button" className="conversation-group-more" disabled={interrupted} onClick={() => newAgentConversation(host, profile.id)}>
          <PlusIcon />{t('ConversationList.startSideChat')}
        </button>
        : <p className="task-list-empty agent-group-empty">{t('ConversationList.agentChatsEmpty')}</p>))}
    </div>
  </li>
}
