import { describe, expect, it } from 'vitest'
import {
  chatReferencesFor, proposalItem, routineRunsNote, scheduledRunMessage, UNATTENDED_NOTE, userAnswerMessage, userQuestionItem, WAKE_NOTE, withoutMessageNotes,
  type ChatReference, type Proposal, type ProposalOutcome, type UserQuestionState
} from '@antumi/protocol'
import { NOTE_CASES, PLAIN, RUN_CASES, STACKED } from '../../protocol/src/message-notes.cases'
import { compactionLabel, questionLine, queuedMessageText, routineNoteText, runLabel } from './chat-text'
import { fill, strings } from './i18n'
import { appendUploadedFiles, uploadedFiles } from './uploaded-files'

describe('messages the user did not write', () => {
  it('names a wake-up the agent booked, a routine’s run and a scheduled one, and nothing of the user’s own', () => {
    expect(runLabel(scheduledRunMessage(WAKE_NOTE, 'look at CI', null, true))).toBe(strings.agentWake)
    expect(runLabel(scheduledRunMessage(UNATTENDED_NOTE, 'look around', 'Morning report'))).toBe(fill(strings.routineRunOf, { title: 'Morning report' }))
    expect(runLabel(scheduledRunMessage(UNATTENDED_NOTE, 'go on'))).toBe(strings.scheduledRun)
    expect(runLabel('look at CI')).toBeNull()
  })
})

describe('queued message previews', () => {
  it('keeps authored text, quotes and references after a routine note', () => {
    const authored = '> Previous result\n\nPlease check @src/example.ts.\n再检查一遍。'
    const file = { path: '/attachments/example.txt', name: 'example.txt', size: 42 }
    const message = appendUploadedFiles(authored, [file], 'codex')
    const { message: noted, shown } = NOTE_CASES.routineRuns[0]!
    const queued = noted.slice(0, -shown.length) + message.text
    const path = '@src/example.ts'
    const start = authored.indexOf(path)
    const mention: ChatReference = { start, end: start + path.length, target: { kind: 'file', path: '/work/src/example.ts', relative: 'src/example.ts' } }
    const references = chatReferencesFor(message.text, queued, [mention, ...message.references])
    expect(queuedMessageText(queued, references)).toBe(authored)
    expect(queued.slice(references[0]?.start, references[0]?.end)).toBe(path)
    expect(uploadedFiles(references)).toEqual([file])
    expect(queuedMessageText(message.text, message.references)).toBe(authored)
  })

  it('uses the same current and older note forms as sent chat', () => {
    for (const { message, shown } of [...Object.values(NOTE_CASES).flat(), STACKED]) {
      expect(queuedMessageText(message)).toBe(shown)
    }
    for (const { message, text } of RUN_CASES) {
      expect(queuedMessageText(message)).toBe(text || runLabel(message))
    }
    for (const text of [...PLAIN, ' \tOrdinary text\n']) expect(queuedMessageText(text)).toBe(text)
  })

  it('labels a note-only queue entry and leaves an attachment-only entry without text', () => {
    expect(queuedMessageText(routineRunsNote([]))).toBe(strings.queuedNoText)
    const file = { path: '/attachments/example.txt', name: 'example.txt', size: 42 }
    const message = appendUploadedFiles('', [file], 'codex')
    expect(queuedMessageText(message.text, message.references)).toBe('')
  })
})

describe('questions and proposals once settled', () => {
  const asked = { questions: [{ question: 'Which branch?' }] }
  const question = (state: UserQuestionState) => questionLine(userQuestionItem({ id: 'q', stageId: 's', asked, state, answers: state === 'answered' ? { q1: ['main'] } : null, askedAt: 1 }))
  it.each([
    ['open', null], ['answered', strings.answered], ['passed', strings.answeredOtherwise], ['dismissed', strings.questionClosed.dismissed],
    ['superseded', strings.questionClosed.superseded], ['closed', strings.questionClosed.closed]
  ] as const)('says a question is %s', (state, ended) => {
    expect(question(state)).toEqual({ text: 'Which branch?', ended })
  })

  const proposal: Proposal = { kind: 'routine', reason: 'daily', fields: { title: 'Report', schedule: { kind: 'manual' }, target: { kind: 'new', agent: 'claude', projectPaths: [], text: 'write it' }, conversationMode: 'new' } }
  const proposed = (state: UserQuestionState, outcome: ProposalOutcome | null = null) => questionLine(proposalItem({
    id: 'p', stageId: 's', card: { question: { id: 'q1', header: '', question: 'Create?', multiSelect: false, options: [] }, context: 'all of it' }, proposal, outcome, state, askedAt: 1
  })).text
  it('says what came of a proposal', () => {
    const name = 'Report'
    expect(proposed('open')).toBe(fill(strings.proposalWaiting, { name }))
    expect(proposed('answered', { kind: 'created', id: 'r', name: 'Daily report' })).toBe(fill(strings.proposalCreated, { name: 'Daily report' }))
    expect(proposed('answered', { kind: 'failed', code: 'x', reason: 'no such project' })).toBe(fill(strings.proposalFailed, { name, reason: 'no such project' }))
    expect(proposed('answered', { kind: 'said', text: 'not now' })).toBe(fill(strings.proposalSaid, { name, text: 'not now' }))
    for (const state of ['dismissed', 'superseded', 'closed'] as const) expect(proposed(state)).toBe(fill(strings.proposalClosed[state], { name }))
  })

  it('shows an answer without the note ahead of it', () => {
    expect(withoutMessageNotes(userAnswerMessage(asked, { q1: ['main'] }))).toBe('Which branch?\n→ main')
  })
})

it('says how a routine’s run came out and when', () => {
  const at = new Date(2026, 0, 14, 9, 5).getTime()
  const note = { runId: 'r', title: 'Report', at, result: '', error: null, conversationId: null }
  expect(routineNoteText({ ...note, outcome: 'completed' }, at)).toBe(fill(strings.routineNote.completed, { time: '9:05' }))
  expect(routineNoteText({ ...note, outcome: 'not-started' }, at)).toBe(fill(strings.routineNote['not-started'], { time: '9:05' }))
})

it('shows the context counts the agent reported before and after a compaction', () => {
  const text = '对话上下文已压缩'
  expect(compactionLabel({ text })).toBe(strings.contextCompacted)
  expect(compactionLabel({ text, compaction: { before: 120_000 } })).toBe(fill(strings.contextCompactedBefore, { before: '120k' }))
  expect(compactionLabel({ text, compaction: { after: 30_000 } })).toBe(fill(strings.contextCompactedAfter, { after: '30k' }))
  expect(compactionLabel({ text, compaction: { before: 120_000, after: 30_000 } })).toBe(fill(strings.contextCompactedRange, { before: '120k', after: '30k' }))
  expect(compactionLabel({ text, compaction: { before: 120_000, after: 30_000, estimated: true } })).toBe(fill(strings.contextCompactedRangeEstimated, { before: '120k', after: '30k' }))
  expect(compactionLabel({ text, compaction: { before: 120_000, estimated: true } })).toBe(fill(strings.contextCompactedBeforeEstimated, { before: '120k' }))
  expect(compactionLabel({ text, compaction: { after: 30_000, estimated: true } })).toBe(fill(strings.contextCompactedAfterEstimated, { after: '30k' }))
  expect(compactionLabel({ text, compaction: { before: 120_000, after: 30_000, estimated: false } })).toBe(fill(strings.contextCompactedRange, { before: '120k', after: '30k' }))
  expect(compactionLabel({ text: 'other' })).toBeNull()
})
