import { useId, useState, type ReactNode } from 'react'
import type { HostKey } from '../../../shared/backend-location'
import type { AgentGroupEntry, AgentGroupSection } from '../conversation-agent-groups'
import { groupActivity } from '../conversation-list-items'
import type { RowMark } from '../host-marks'
import type { CoreState } from '../host-store'
import { t } from '../i18n'
import { useMerged } from '../merged-hosts'
import { MascotAvatar } from './AgentAvatar'
import { ConversationActivityBadge } from './ConversationGroupActivity'
import { Mark } from './HostMark'
import { ChevronDownIcon } from './icons'

const unseenIds = (state: CoreState) => state.unseen
const agentKey = (host: HostKey, id: string) => `${host} ${id}`

export function ConversationAgentGroups({ sections, query, current, markOf, interrupted, rows }: {
  sections: readonly (AgentGroupSection & { host: HostKey })[]
  query: string
  current: string | null
  markOf: (host: HostKey) => RowMark
  interrupted: (host: HostKey) => boolean
  rows: (host: HostKey, entry: AgentGroupEntry) => ReactNode
}) {
  const [choices, setChoices] = useState(new Map<string, { expanded: boolean; current: string | null }>())
  const [searchFolds, setSearchFolds] = useState({ query, keys: new Set<string>() })
  if (searchFolds.query !== query) setSearchFolds({ query, keys: new Set() })
  const unseen = useMerged(unseenIds)
  return sections.map(({ host, id, label, items }) => (
    <section key={agentKey(host, id)} className="conversation-group agent-group-section" aria-label={label}>
      <h3 className="conversation-group-title">
        <span className="conversation-group-label" title={label}>{label}</span>
        <span className="count" title={t('ConversationList.agentCount', { count: items.length })}>{items.length}</span>
      </h3>
      <ul>
        {items.map((entry) => {
          const { profile } = entry
          const key = agentKey(host, profile.id)
          const choice = choices.get(key)
          const selected = entry.items.some((item) => item.id === current)
          const expanded = query ? searchFolds.query !== query || !searchFolds.keys.has(key) :
            choice?.expanded === true || (selected && choice?.current !== current)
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
            <Mark host={host} mark={markOf(host)} interrupted={interrupted(host)} />
            {!expanded && <ConversationActivityBadge counts={groupActivity(entry.items, unseen)} />}
          </>
          return <AgentDisclosure key={key} entry={entry} expanded={expanded} toggle={toggle} trailing={trailing}>
            {expanded && entry.items.length > 0 ? <ul className="agent-group-chats">{rows(host, entry)}</ul> : null}
          </AgentDisclosure>
        })}
      </ul>
    </section>
  ))
}

function AgentDisclosure({ entry: { profile, items }, expanded, toggle, trailing, children }: {
  entry: AgentGroupEntry
  expanded: boolean
  toggle: () => void
  trailing: ReactNode
  children: ReactNode
}) {
  const disclosure = useId()
  const count = t('ConversationList.agentChatCount', { count: items.length })
  return <li>
    <button type="button" className="task-row conversation-row agent-group-agent-row" aria-expanded={expanded} aria-controls={disclosure} title={profile.name} onClick={toggle}>
      <span className="agent-status-mark" data-glyph="idle"><MascotAvatar id={profile.id} avatar={profile.avatar} /></span>
      <span className="task-row-title">{profile.name}</span>
      <span className="agent-group-agent-trailing">
        {trailing}
        <span className="count" aria-hidden="true" title={count}>{items.length}</span>
        <span className="visually-hidden">{count}</span>
        <span className="conversation-family-fold" data-expanded={expanded || undefined} aria-hidden="true"><ChevronDownIcon /></span>
      </span>
    </button>
    <div id={disclosure} hidden={!expanded}>
      {expanded && (children ?? <p className="task-list-empty agent-group-empty">{t('ConversationList.agentChatsEmpty')}</p>)}
    </div>
  </li>
}
