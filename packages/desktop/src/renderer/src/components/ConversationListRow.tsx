import { Fragment, memo, type DragEvent, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { shallow } from 'zustand/shallow'
import { checkArchiveDiscussion, checkMoveConversationProject, sourceLabel, type Conversation, type ConversationSearchHit, type Discussion, type LineageNode, type OriginKind, type Squad, type Task } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { requestChatFind } from '../chat-find-requests'
import { sameItem, taskArchived, type ListItem } from '../conversation-list-items'
import { familySummary, relationLabel } from '../conversation-list-lineage'
import { canSplit } from '../conversation-split'
import { conversationGlyph, conversationState, shortTimeAgo } from '../conversation-state'
import { selectTask, useConversationArchiveSupported, useConversationPinSupported, useCore, useDiscussionArchiveSupported, useMemberArchiveSupported, useTaskRowsSupported } from '../core-store'
import { archiveDiscussion, discussionProgress, renameDiscussion, setDiscussionPinned } from '../discussions'
import { useHostPreferences } from '../host-preferences'
import type { RowMark } from '../host-marks'
import { HostScope, useHostKey } from '../host-scope'
import { getLanguage, t } from '../i18n'
import { useAgentIdentity } from '../agent-identity'
import { STATUS_LABEL } from '../labels'
import { usePreferences, type RowGrouping } from '../preferences'
import type { PullRequestLine } from '../pull-requests'
import type { ProjectDragSource } from '../sidebar-order'
import { saveTaskText } from '../unsaved-edits'
import { selectDiscussion } from '../window-store'
import { conversationActivity, type TeamStatus } from '../work-activity'
import { ChannelOrigin } from './ChannelOrigin'
import { ContextUsage } from './ContextUsage'
import { archiveConversation, conversationPlacing, pinConversation, renameConversation, RowQuickActions, type RowQuickAction } from './ConversationActions'
import { ConversationGroupActivity } from './ConversationGroupActivity'
import type { useConversationPeek } from './ConversationPeek'
import { ConversationStanding, useRowStanding, type RowStanding } from './ConversationStanding'
import { ConversationMark } from './ConversationStatus'
import { DiscussionMark, DiscussionMarks } from './DiscussionActions'
import { Mark, ShortMark } from './HostMark'
import { BoardIcon, ChevronDownIcon } from './icons'
import { PluginBadges } from './PluginBadges'
import { ProjectIcon } from './ProjectIcon'
import { projectName, projectNames } from './ProjectPicker'
import { SourceCommentBadge } from './SourceUpdatesPanel'
import { SquadMark } from './TeamBadge'
import { TitleEditor } from './TitleEditor'

type GroupBy = RowGrouping

// What the list does for its rows, one for all of them and the same from one drawing to the next.
export type RowActions = {
  moveByKey: (row: SortableRow, event: KeyboardEvent<HTMLButtonElement>) => void
  dragStart: (row: SortableRow, event: DragEvent<HTMLButtonElement>) => void
  dragEnd: (row: SortableRow) => void
  peek: ReturnType<typeof useConversationPeek>['rowProps']
  open: (conversation: Conversation, event: MouseEvent) => void
  menu: (id: string, event: MouseEvent<HTMLElement>) => void
  endRename: () => void
  toggleFamily: (host: HostKey, id: string) => void
}

// What may be dragged: into another place of its `scope` where the list is ordered by hand, beside
// the conversation in front (`split`), or to another project.
export type SortableRow = { host: HostKey; id: string; scope?: string; split?: boolean; projectMove?: ProjectDragSource; orderId?: string }

export type SidebarHeaderSort = (host: HostKey, id: string) => { handle: ReactNode; drop: HTMLAttributes<HTMLElement> } | undefined

export function sortableProps(row: SortableRow, actions: Pick<RowActions, 'moveByKey' | 'dragStart' | 'dragEnd'>) {
  const { id, scope, split = false, projectMove } = row
  const draggable = Boolean(scope) || split || Boolean(projectMove)
  return {
    draggable,
    'data-sidebar-order-id': scope ? row.orderId ?? id : undefined,
    'aria-keyshortcuts': scope ? 'Alt+ArrowUp Alt+ArrowDown' : undefined,
    onKeyDown: scope ? (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') actions.moveByKey(row, event)
    } : undefined,
    onDragStart: draggable ? (event: DragEvent<HTMLButtonElement>) => actions.dragStart(row, event) : undefined,
    onDragEnd: draggable ? () => actions.dragEnd(row) : undefined
  }
}

// How a row stands among those around it. `origin` names its source unless it sits right under it
// (`relation`, said from the root's side); `family` is a root with what came from it, folded or not.
// `underAgent`: listed under its agent or team, whose name it need not carry. `project`: the one a row
// may be dragged out of, null for none; undefined where rows are not moved between projects.
export type RowProps = {
  host: HostKey
  item: ListItem
  heading: GroupBy
  // How it says which computer it is on (host-marks.ts), and whether that one is out of reach.
  mark: RowMark
  interrupted: boolean
  now: number
  // What the texts are in, for the row to be drawn anew when that changes.
  language: string
  current: boolean
  renaming: boolean
  menuOpen: boolean
  pane?: number
  origin: string | null
  relation?: OriginKind
  family?: LineageNode<ListItem>
  expanded: boolean
  underAgent: boolean
  orderScope?: string
  project?: string | null
  query: string
  hit?: ConversationSearchHit
  // The team whose lead's home this is: the row stands for the team, by its badge and name.
  squad?: Squad
  canOpen?: () => boolean
  actions: RowActions
}

// Beside a row's title: a child's relation to its root, or a root's family in counts, with what its
// hidden rows are up to while folded.
function RowLineage({ relation, family, expanded }: Pick<RowProps, 'relation' | 'family' | 'expanded'>) {
  if (relation === 'delegated') return null
  if (relation) return <span className="conversation-relation">{relationLabel(relation)}</span>
  if (!family) return null
  const summary = familySummary(family)
  return <>
    <span className="conversation-family-counts"><span className="conversation-family-chip" title={summary}>{summary}</span></span>
    {!expanded && <ConversationGroupActivity items={family.children.map((child) => child.item)} />}
  </>
}

// A root's fold, after its age. Clicked, it folds rather than opens the row; keyboards reach the
// same fold through the row's own toggle (see `row`).
function FamilyFold({ family, expanded, onToggle }: { family: NonNullable<RowProps['family']>; expanded: boolean; onToggle: () => void }) {
  return <span className="conversation-family-fold" data-expanded={expanded || undefined} title={`${expanded ? t('ChatVisualization.collapse') : t('ChatVisualization.expand')} · ${familySummary(family)}`}
    onClick={(event) => { event.stopPropagation(); event.preventDefault(); onToggle() }}>
    <ChevronDownIcon />
  </span>
}

// The list's age, short, with the moment itself on hover.
function Age({ at, now, children }: { at: number; now: number; children?: ReactNode }) {
  return <span className="conversation-age" title={new Date(at).toLocaleString(getLanguage())}>{children}{shortTimeAgo(at, now)}</span>
}

export function ConversationSnippet({ id, text, query }: { id?: string; text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query.toLowerCase())
  return <span id={id} className="conversation-snippet">{at < 0 ? text :
    <>{text.slice(0, at)}<mark>{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</>}</span>
}

// Under a project's heading, the primary project goes without saying: only the others it reaches.
export function metaProjects(host: HostKey, paths: readonly string[], underProject: boolean): string | null {
  if (!underProject) return projectNames(host, paths)
  const others = paths.slice(1)
  return others.length > 0 ? `+${others.map((path) => projectName(host, path)).join(t('labels.listSeparator'))}` : null
}

// How its pull request stands, where the row is at rest.
function pullText(pull: PullRequestLine): string {
  return pull.state === 'merged' ? t('PullRequest.row.merged', { name: pull.name }) : t('PullRequest.row.waiting', { name: pull.name, done: pull.done, total: pull.total })
}

// A row's second line, most telling first as its end is what gets cut: how it stands, then what it
// is on or asked, who it is and where.
function MetaParts({ parts }: { parts: readonly (ReactNode | false | null | undefined)[] }) {
  return parts.filter(Boolean).map((part, index) => <Fragment key={index}>{index > 0 && <span className="meta-dot" aria-hidden="true"> · </span>}{part}</Fragment>)
}

// `heading` is what the group it is listed under is named after, which the row leaves out.
// `underAgent`: listed under its agent, whose name it need not carry.
function ConversationMeta({ conversation, standing, pull, heading = 'none', origin = null, underAgent = false }: { conversation: Conversation; standing: RowStanding; pull?: PullRequestLine; heading?: GroupBy; origin?: string | null; underAgent?: boolean }) {
  const host = useHostKey()
  useHostPreferences((p) => p.projectNames)
  const { label: agent } = useAgentIdentity(conversation)
  const { profile, source } = conversation
  const detail = conversationActivity(conversation, conversation.agent)?.detail
  const paths = conversation.projectGroupPath ? [conversation.projectGroupPath, ...conversation.projectPaths.slice(1)] : conversation.projectPaths
  const projects = metaProjects(host, paths, heading === 'project')
  const marked = usePreferences((state) => state.projectIconStyle !== 'folder')
  const resting = standing.glyph === 'idle'
  const named = heading !== 'agent' && !underAgent
  // A home conversation bears its agent's name already; a plain chat's mark is its agent's logo, so
  // its name only stands in where the line would be empty.
  const who = named && profile && profile.name !== conversation.title ? profile.name : null
  const parts = [
    !resting && <ConversationStanding standing={standing} />,
    detail && detail !== standing.label && <span className="conversation-live">{detail}</span>,
    resting && pull && <span className="conversation-live">{pullText(pull)}</span>,
    conversation.autoInvestigationId && <span className="conversation-auto-label">{t('AutoInvestigation.automatic')}</span>,
    // The row's mark already says which source; its name stays in the tooltip.
    source && <span className="conversation-source-info" title={sourceLabel(source)}>{source.key}</span>,
    // Opened for a chat platform's asker, which the title alone does not say.
    conversation.channel && <span className="conversation-source-info"><ChannelOrigin conversation={conversation} /></span>,
    who,
    origin && <span className="conversation-row-origin" title={origin}>{origin}</span>,
    projects !== null && <span className="conversation-projects">{marked && heading !== 'project' && paths[0] && <ProjectIcon path={paths[0]} />}{projects}</span>
  ]
  return <MetaParts parts={parts.some(Boolean) ? parts : [agent]} />
}

// A task's row carries the board's icon, as the sidebar's 任务 entry has it, in the same status ring
// as a conversation's mark; the task's own status is the pill in the meta line.
function TaskMark({ task, conversation, team, waiting = false }: { task: Task; conversation: Conversation; team?: TeamStatus; waiting?: boolean }) {
  const unseen = useCore((s) => Boolean(s.unseen[conversation.id]))
  const own = team ? team.glyph === 'idle' && unseen ? 'unseen' : team.glyph : conversationGlyph(conversation, unseen)
  const glyph = own === 'idle' && waiting ? 'waiting' : own
  const state = conversationState(conversation)
  const label = glyph === 'unseen' ? t('ConversationStatus.newActivity') : state.label
  const status = (detail: string) => team ? team.label : `${STATUS_LABEL[task.status]} · ${detail}`
  return (
    <span className="agent-status-mark task-mark" data-glyph={glyph} role="img" aria-label={`${t('sidebar.tasks')} · ${status(label)}`} title={status(state.detail ?? label)}>
      <BoardIcon />
      {glyph !== 'idle' && <span className="agent-status-ring" aria-hidden="true" />}
    </span>
  )
}

// As a conversation's. A team says how all of it stands, and its name; a task of one says its own
// status where its chat at rest would say nothing.
function TaskMeta({ task, conversation, team, standing, pull, heading = 'none', origin = null, underTeam = false }: { task: Task; conversation: Conversation; team?: TeamStatus; standing: RowStanding; pull?: PullRequestLine; heading?: GroupBy; origin?: string | null; underTeam?: boolean }) {
  const host = useHostKey()
  useHostPreferences((p) => p.projectNames)
  const { label: agent } = useAgentIdentity(conversation)
  const squad = useCore((s) => task.squadId ? s.squads[task.squadId]?.name : undefined)
  const detail = team ? null : conversationActivity(conversation, conversation.agent)?.detail
  const projects = metaProjects(host, task.repos.map((repo) => repo.path), heading === 'project')
  const resting = standing.glyph === 'idle'
  return <MetaParts parts={[
    !resting && <ConversationStanding standing={standing} />,
    detail && detail !== standing.label && <span className="conversation-live">{detail}</span>,
    team ? (resting || standing.glyph === 'unseen') && <span className="conversation-task-status" data-status={task.status}>{team.label}</span>
      : (resting || task.status !== 'running') && <span className="conversation-task-status" data-status={task.status}>{STATUS_LABEL[task.status]}</span>,
    resting && pull && <span className="conversation-live">{pullText(pull)}</span>,
    team ? !underTeam && squad : heading !== 'agent' && (conversation.profile?.name ?? agent),
    origin && <span className="conversation-row-origin" title={origin}>{origin}</span>,
    projects
  ]} />
}

// Its members' marks and where it stands; that it is a group chat, its status mark says.
function DiscussionMeta({ discussion, heading = 'none' }: { discussion: Discussion; heading?: GroupBy }) {
  const host = useHostKey()
  useHostPreferences((p) => p.projectNames)
  const projects = metaProjects(host, discussion.projectPaths, heading === 'project')
  return (
    <>
      <DiscussionMarks discussion={discussion} />
      <span className="conversation-live">{discussionProgress(discussion)}</span>
      {projects !== null && <>{' · '}{projects}</>}
    </>
  )
}

// What a row offers under the pointer: its menu's pin and archive, on the same terms.
export function itemQuickActions(
  item: ListItem,
  support: { pin: boolean; archive: boolean; memberArchive: boolean; discussionArchive: boolean; taskRows: boolean }
): RowQuickAction[] {
  const actions: RowQuickAction[] = []
  if (item.kind === 'conversation') {
    const { conversation } = item
    const { archived, busy, ...may } = conversationPlacing(conversation, support.memberArchive)
    const pinned = conversation.pinnedAt != null
    if (support.pin && may.pin) {
      actions.push({
        kind: 'pin',
        label: pinned ? t('ConversationActions.unpin') : t('ConversationActions.pin'),
        active: pinned,
        onClick: () => void pinConversation(conversation.id, !pinned),
      })
    }
    if (support.archive && may.archive) {
      actions.push({
        kind: 'archive',
        label: archived ? t('ArchivedBar.unarchive') : t('ConversationActions.archive'),
        disabled: !archived && busy,
        title: !archived && busy ? t('ConversationActions.waitUntilTheAgentFinishesThisTurn') : undefined,
        onClick: () => void archiveConversation(conversation.id, !archived),
      })
    }
    return actions
  }
  if (item.kind === 'discussion') {
    const { discussion } = item
    const archived = discussion.archivedAt !== null
    const pinned = discussion.pinnedAt !== null
    if (!archived) {
      actions.push({
        kind: 'pin',
        label: pinned ? t('ConversationActions.unpin') : t('ConversationActions.pin'),
        active: pinned,
        onClick: () => void setDiscussionPinned(discussion.id, !pinned),
      })
    }
    if (support.discussionArchive) {
      const blocked = !archived && checkArchiveDiscussion(discussion) !== null
      actions.push({
        kind: 'archive',
        label: archived ? t('ArchivedBar.unarchive') : t('ConversationActions.archive'),
        disabled: blocked,
        title: blocked ? t('SidebarDiscussions.waitUntilMembersFinishOrPauseFirst') : undefined,
        onClick: () => void archiveDiscussion(discussion.id, !archived),
      })
    }
    return actions
  }
  if (support.taskRows && !taskArchived(item.task)) {
    const pinned = item.conversation.pinnedAt != null
    actions.push({
      kind: 'pin',
      label: pinned ? t('ConversationActions.unpin') : t('ConversationActions.pin'),
      active: pinned,
      onClick: () => void pinConversation(item.conversation.id, !pinned),
    })
  }
  return actions
}

export function ItemQuickActions({ item, withFold, onMenu }: { item: ListItem; withFold?: boolean; onMenu: (event: MouseEvent<HTMLElement>) => void }) {
  const pin = useConversationPinSupported()
  const archive = useConversationArchiveSupported()
  const memberArchive = useMemberArchiveSupported()
  const discussionArchive = useDiscussionArchiveSupported()
  const taskRows = useTaskRowsSupported()
  return <RowQuickActions actions={itemQuickActions(item, { pin, archive, memberArchive, discussionArchive, taskRows })} withFold={withFold} onContextMenu={onMenu} />
}

// A row stands for itself: it is drawn again only as something it shows changes, however many there
// are beside it, on its host or another.
export const ConversationListRow = memo(function ConversationListRow(props: RowProps) {
  const { item } = props
  return <HostScope host={props.host}>
    {item.kind === 'conversation' ? <ConversationRow {...props} conversation={item.conversation} pull={item.pull} />
      : item.kind === 'discussion' ? <DiscussionRow {...props} discussion={item.discussion} />
      : <TaskRow {...props} task={item.task} conversation={item.conversation} team={item.team} pull={item.pull} />}
    {!props.renaming && !props.interrupted && <ItemQuickActions item={item} withFold={Boolean(props.family)} onMenu={(event) => props.actions.menu(item.id, event)} />}
  </HostScope>
}, (a, b) => {
  const { item, family, ...rest } = a
  const { item: nextItem, family: nextFamily, ...next } = b
  return shallow(rest, next) && sameItem(item, nextItem) && sameFamily(family, nextFamily)
})

function sameFamily(a: RowProps['family'], b: RowProps['family']): boolean {
  if (!a || !b) return a === b
  return a.children.length === b.children.length && a.children.every((child, i) => {
    const other = b.children[i]
    return other !== undefined && sameItem(child.item, other.item) && child.origin?.kind === other.origin?.kind
  })
}

function ConversationRow({ conversation, pull, host, heading, mark, interrupted, now, current, renaming, menuOpen, pane, origin, relation, family, expanded, underAgent, orderScope, project, query, hit, squad, canOpen, actions }: RowProps & { conversation: Conversation; pull?: PullRequestLine }) {
  const standing = useRowStanding(conversation)
  const meta = <span className="task-row-meta"><Mark mark={mark} interrupted={interrupted} /><ConversationMeta conversation={conversation} standing={standing} pull={pull} heading={heading} origin={origin} underAgent={underAgent} /></span>
  // A row that stands for itself carries its own project (null when it has none, as in 无项目); one
  // listed under a pinned agent belongs to that agent, and a task's or a group chat's chat has its
  // project where the task or chat stands.
  const projectMove = project !== undefined && !underAgent && checkMoveConversationProject(conversation) === null
    ? { host, id: conversation.id, title: conversation.title, project, ...(orderScope ? { scope: orderScope } : {}) }
    : undefined
  if (renaming) return <div className="task-row conversation-row" data-renaming>
    <ConversationMark conversation={conversation} waiting={pull?.state === 'waiting'} />
    <span className="conversation-row-title">
      <TitleEditor title={conversation.title} label={t('ConversationList.conversationTitle')} onSave={(title) => void renameConversation(conversation.id, title)} onDone={actions.endRename} />
    </span>
    {meta}
  </div>
  return <button
    type="button"
    className="task-row conversation-row"
    data-conversation-id={conversation.id}
    data-under-agent={underAgent || undefined}
    data-menu-open={menuOpen || undefined}
    data-interrupted={interrupted || undefined}
    aria-current={current}
    {...actions.peek(conversation.id)}
    {...sortableProps({ host, id: conversation.id, scope: orderScope, split: canSplit(conversation), projectMove }, actions)}
    onClick={(event) => {
      if (canOpen && !canOpen()) return
      if (hit) requestChatFind(conversation.id, query, hit.message)
      actions.open(conversation, event)
    }}
    onContextMenu={(event) => actions.menu(conversation.id, event)}
  >
    {squad ? <SquadMark squad={squad} /> : <ConversationMark conversation={conversation} waiting={pull?.state === 'waiting'} />}
    <span className="conversation-row-title">
      <span className="task-row-title">{squad?.name ?? conversation.title}</span><SourceCommentBadge target={{ kind: 'conversation', id: conversation.id }} />
      <PluginBadges kind="conversation" id={conversation.id} />
      {squad && <span className="sidebar-team-lead" title={conversation.title}>{conversation.title}</span>}
      <RowLineage relation={relation} family={family} expanded={expanded} />
    </span>
    <span className="conversation-trailing">
      <span className="conversation-trailing-top">
        <ShortMark mark={mark} interrupted={interrupted} />
        <ConversationStanding standing={standing} short />
        {pane !== undefined
          ? <span className="pane-chip" data-active={current} aria-label={t('ConversationList.inPane', { value1: pane })}>{pane}</span>
          : <Age at={conversation.updatedAt} now={now} />}
        {family && <FamilyFold family={family} expanded={expanded} onToggle={() => actions.toggleFamily(host, conversation.id)} />}
      </span>
      {conversation.context && <ContextUsage context={conversation.context} showTokens shape="meter" />}
    </span>
    {meta}
    {hit?.snippet && <ConversationSnippet text={hit.snippet} query={query} />}
  </button>
}

// A group chat opens its page: it is not dragged into a split, as its members' conversations are not.
function DiscussionRow({ discussion, host, heading, mark, interrupted, now, current, renaming, menuOpen, orderScope, actions }: RowProps & { discussion: Discussion }) {
  const meta = <span className="task-row-meta"><Mark mark={mark} interrupted={interrupted} /><DiscussionMeta discussion={discussion} heading={heading} /></span>
  if (renaming) return <div className="task-row conversation-row" data-renaming>
    <DiscussionMark discussion={discussion} />
    <TitleEditor title={discussion.title} label={t('DiscussionView.groupChatTitle')} onSave={(title) => void renameDiscussion(discussion.id, title)} onDone={actions.endRename} />
    {meta}
  </div>
  return <button
    type="button"
    className="task-row conversation-row"
    data-discussion-id={discussion.id}
    data-menu-open={menuOpen || undefined}
    data-interrupted={interrupted || undefined}
    aria-current={current}
    {...actions.peek(discussion.id)}
    {...sortableProps({ host, id: discussion.id, scope: orderScope }, actions)}
    onClick={() => selectDiscussion(discussion.id)}
    onContextMenu={(event) => actions.menu(discussion.id, event)}
  >
    <DiscussionMark discussion={discussion} />
    <span className="task-row-title">{discussion.title}</span>
    <Age at={discussion.updatedAt} now={now}><ShortMark mark={mark} interrupted={interrupted} /></Age>
    {meta}
  </button>
}

// A task's row opens the task on its chat, where the task's own header and toolbar are; it is not
// dragged into a split, as its chat cannot stand beside a conversation.
function TaskRow({ task, conversation, team, pull, host, heading, mark, interrupted, now, current, renaming, menuOpen, origin, relation, family, expanded, underAgent, orderScope, query, hit, canOpen, actions }: RowProps & { task: Task; conversation: Conversation; team?: TeamStatus; pull?: PullRequestLine }) {
  const standing = useRowStanding(conversation, team)
  const meta = <span className="task-row-meta"><Mark mark={mark} interrupted={interrupted} /><TaskMeta team={team} standing={standing} pull={pull} task={task} conversation={conversation} heading={heading} origin={origin} underTeam={underAgent} /></span>
  if (renaming) return <div className="task-row conversation-row" data-renaming>
    <TaskMark team={team} task={task} conversation={conversation} waiting={pull?.state === 'waiting'} />
    <span className="conversation-row-title">
      <TitleEditor title={task.title} label={t('NewTaskDialog.taskTitle')} onSave={(title) => saveTaskText(host, task.id, 'title', title)} onDone={actions.endRename} />
    </span>
    {meta}
  </div>
  return <button
    type="button"
    className="task-row conversation-row"
    data-task-id={task.id}
    data-menu-open={menuOpen || undefined}
    data-interrupted={interrupted || undefined}
    aria-current={current}
    {...actions.peek(task.id)}
    {...sortableProps({ host, id: task.id, scope: orderScope }, actions)}
    onClick={() => {
      if (canOpen && !canOpen()) return
      if (hit) requestChatFind(conversation.id, query, hit.message)
      selectTask(task.id, 'chat')
    }}
    onContextMenu={(event) => actions.menu(task.id, event)}
  >
    <TaskMark team={team} task={task} conversation={conversation} waiting={pull?.state === 'waiting'} />
    <span className="conversation-row-title">
      <span className="task-row-title">{task.title}</span><SourceCommentBadge target={{ kind: 'task', id: task.id }} />
      <PluginBadges kind="task" id={task.id} />
      <RowLineage relation={relation} family={family} expanded={expanded} />
    </span>
    <span className="conversation-trailing">
      <span className="conversation-trailing-top"><ShortMark mark={mark} interrupted={interrupted} /><ConversationStanding standing={standing} short /><Age at={Math.max(task.updatedAt, conversation.updatedAt)} now={now} />{family && <FamilyFold family={family} expanded={expanded} onToggle={() => actions.toggleFamily(host, task.id)} />}</span>
      {conversation.context && <ContextUsage context={conversation.context} showTokens shape="meter" />}
    </span>
    {meta}
    {hit?.snippet && <ConversationSnippet text={hit.snippet} query={query} />}
  </button>
}
