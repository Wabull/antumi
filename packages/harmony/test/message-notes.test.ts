import { beforeAll, expect, it } from 'vitest'
import { routineRunsNote } from '@antumi/protocol'
import { HANDOFF_CASES, NOTE_CASES, PLAIN, RUN_CASES, STACKED } from '../../protocol/src/message-notes.cases'
import { queuedMessageText, runLabel } from '../entry/src/main/ets/model/chat-text'
import { handoffNote, scheduledRunIn, withoutMessageNotes } from '../entry/src/main/ets/model/message-notes'
import { useResourceWords } from './words'

beforeAll(() => useResourceWords())

// The app cannot run protocol's reading of these, so it is held to the same messages, made as core
// makes them. A failure here means protocol has a note, or words one, that model/message-notes.ts
// does not take off yet.

it.each(Object.entries(NOTE_CASES))('takes off what core says ahead of a message: %s', (_kind, cases) => {
  for (const { message, shown } of cases) expect(withoutMessageNotes(message)).toBe(shown)
})

it('takes them all off at once', () => {
  expect(withoutMessageNotes(STACKED.message)).toBe(STACKED.shown)
  expect(scheduledRunIn(STACKED.message)).toEqual({ routine: null, wake: true, text: STACKED.shown })
})

it('tells a run nobody typed, who it is from and what it asked', () => {
  for (const { message, routine, wake, text } of RUN_CASES) {
    expect(scheduledRunIn(message)).toEqual({ routine, wake, text })
    expect(withoutMessageNotes(message)).toBe(text)
  }
})

it('tells a handoff, and what the user added to it', () => {
  for (const { message, note } of HANDOFF_CASES) expect(handoffNote(message)).toBe(note)
})

it('leaves the user’s own words as they are', () => {
  for (const text of PLAIN) expect([withoutMessageNotes(text), scheduledRunIn(text)]).toEqual([text, null])
})

it('previews current and older queued notes like sent chat and labels note-only entries', () => {
  for (const { message, shown } of [...Object.values(NOTE_CASES).flat(), STACKED]) {
    expect(queuedMessageText(message)).toBe(shown)
  }
  for (const { message, text } of RUN_CASES) {
    expect(queuedMessageText(message)).toBe(text || runLabel(message))
  }
  expect(queuedMessageText(routineRunsNote([]))).toBe('无消息正文')
  expect(queuedMessageText('')).toBe('')
})

it('keeps the author’s queued text, quotes and path after a routine note', () => {
  const authored = '> Previous result\n\nPlease check @src/example.ts.\n再检查一遍。'
  const { message, shown } = NOTE_CASES.routineRuns[0]!
  expect(queuedMessageText(message.slice(0, -shown.length) + authored)).toBe(authored)
  for (const text of [...PLAIN, ' \tOrdinary text\n']) expect(queuedMessageText(text)).toBe(text)
})
