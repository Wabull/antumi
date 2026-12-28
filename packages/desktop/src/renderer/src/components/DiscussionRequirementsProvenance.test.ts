import { container, elements, FakeElement, handler, testDocument } from '../test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRpcClient, DEFAULT_DISCUSSION_REQUIREMENTS, Discussion, DiscussionPreset, type DiscussionRequirementPreset, type RpcConnection } from '@antumi/protocol'
import { setLanguage, setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { testCore, inTestHost } from '../test-host'
import { useWindow } from '../window-store'
import { DISCUSSION_FORMATS } from '../discussion-formats'
import { defaultDiscussionRequirements, discussionRequirementPresetText, DISCUSSION_REQUIREMENT_PRESETS } from '../discussion-requirements'
import { DiscussionDraft } from './DiscussionDraft'
import { PresetEditor } from './DiscussionPresets'

const frames: Array<{ method: string; params: Record<string, unknown> }> = []
const send = (frame: string) => frames.push(JSON.parse(frame))
const connection = (features: readonly string[]): RpcConnection => ({ ...createRpcClient(send), features, close() {}, closed: new Promise(() => {}) })

let root: Root | null = null
let page: FakeElement | null = null
const settled = () => act(async () => { for (let turn = 0; turn < 30; turn++) await Promise.resolve() })

beforeEach(() => {
  frames.length = 0
  setLocale('en')
  testCore.setState({
    ...testCore.getInitialState(),
    connection: 'connected',
    rpc: connection(['discussion-formats', 'discussion-requirements', 'discussion-model-providers', 'discussion-presets'])
  }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(DEFAULT_PREFERENCES, true)
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  page = null
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  setLocale('zh-CN')
})

async function mount(node: ReturnType<typeof createElement>): Promise<FakeElement> {
  const made = container()
  page = made.node
  root = createRoot(made.element)
  await act(async () => { root?.render(inTestHost(node)) })
  return page
}

const byClass = (name: string) => (element: FakeElement) => (element.getAttribute('class') ?? '').split(' ').includes(name)
const requirementsField = () => {
  const found = elements(page!, byClass('discussion-draft-requirements'))[0]
  if (!found) throw new Error('no requirements textarea')
  return found
}
const valueOf = (element: FakeElement): string => {
  const key = Object.keys(element).find((each) => each.startsWith('__reactProps$'))
  const props: unknown = key ? Reflect.get(element, key) : undefined
  if (typeof props === 'object' && props !== null) {
    const value: unknown = Reflect.get(props, 'value') ?? Reflect.get(props, 'defaultValue')
    if (typeof value === 'string') return value
  }
  return element.textContent
}
const startButton = () => {
  const found = elements(page!, (element) => element.nodeName === 'BUTTON' && (element.getAttribute('class') ?? '').split(' ').includes('discussion-draft-start'))[0]
  if (!found) throw new Error('no start button')
  return found
}
async function openRequirements(): Promise<void> {
  const button = elements(page!, (element) => element.nodeName === 'BUTTON' && element.getAttribute('aria-haspopup') === 'dialog'
    && (element.textContent.includes('Requirements') || element.textContent.includes('讨论要求')))[0]
  if (!button) throw new Error('no requirements trigger')
  await act(async () => { handler(button, 'onClick')({}) })
}
async function changeRequirements(value: string): Promise<void> {
  await act(async () => { handler(requirementsField(), 'onChange')({ target: { value } }) })
}
const presetTrigger = (): FakeElement => {
  const parent = requirementsField().parentNode
  if (!parent) throw new Error('requirements field has no parent')
  const trigger = elements(parent, (element) => element.nodeName === 'BUTTON' && element.getAttribute('aria-haspopup') === 'menu')[0]
  if (!trigger) throw new Error('no preset picker')
  return trigger
}
const presetLabel = (id: DiscussionRequirementPreset): string => DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === id)?.label ?? ''
async function choosePreset(id: DiscussionRequirementPreset): Promise<void> {
  const trigger = presetTrigger()
  await act(async () => { handler(trigger, 'onClick')({}) })
  const label = presetLabel(id)
  const option = elements(testDocument.body, (element) => element.getAttribute('role') === 'menuitemradio' && element.textContent.includes(label))[0]
  if (!option) throw new Error(`no preset option ${id}`)
  await act(async () => { handler(option, 'onClick')({}) })
}
async function language(locale: 'en' | 'zh-CN' | 'pt-BR'): Promise<void> {
  await act(async () => { await setLanguage(locale) })
}
function requested(method: string): Record<string, unknown> {
  const found = frames.find((frame) => frame.method === method)
  if (!found) throw new Error(`no ${method} request`)
  return found.params
}

const members = [
  { agent: 'claude' as const, name: 'Ann', role: '' },
  { agent: 'codex' as const, name: 'Bob', role: '' }
]
const basePreset = DiscussionPreset.parse({
  id: '00000000-0000-4000-8000-000000000901',
  name: 'Saved config',
  members,
  chair: 0,
  format: 'roundtable',
  maxRounds: 3,
  anonymous: false,
  createdAt: 1,
  updatedAt: 2
})

describe('localized managed discussion requirements', () => {
  it('starts a new English draft on the English default and follows locale changes both ways', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())
    expect(valueOf(requirementsField())).not.toMatch(/\p{Script=Han}/u)
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    await language('en')
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())
    expect(page!.textContent).toContain('Requirements')
  })

  it('preserves an explicitly edited English override through locale changes and submits it as authored', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await changeRequirements('Use concise English with a table.')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe('Use concise English with a table.')
    await language('en')
    expect(valueOf(requirementsField())).toBe('Use concise English with a table.')
    await act(async () => { handler(startButton(), "onClick")({}) })
    await settled()
    expect(requested('discussions.create')).toMatchObject({ requirements: 'Use concise English with a table.', requirementsDefault: false })
  })

  it('preserves a Chinese/multilingual override and a deliberately cleared value through restore and submit', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await changeRequirements('请用中文总结，Keep API names as-is。')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe('请用中文总结，Keep API names as-is。')
    await changeRequirements('')
    await language('en')
    expect(valueOf(requirementsField())).toBe('')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe('')
    expect(page!.textContent).toContain('讨论要求：无')
    await act(async () => { handler(startButton(), "onClick")({}) })
    await settled()
    expect(requested('discussions.create')).toMatchObject({ requirements: '', requirementsDefault: false })
  })

  it('restores managed preset defaults in the current locale and keeps authored matches untouched', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, {
      from: null,
      preset: { ...basePreset, requirements: DEFAULT_DISCUSSION_REQUIREMENTS, requirementsDefault: true }
    }))
    await openRequirements()
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    expect(page!.textContent).toContain('讨论要求')
    act(() => { root?.unmount() })
    root = null

    useWindow.setState(useWindow.getInitialState(), true)
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, {
      from: null,
      preset: { ...basePreset, requirements: DEFAULT_DISCUSSION_REQUIREMENTS, requirementsDefault: false }
    }))
    await openRequirements()
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    await act(async () => { handler(startButton(), "onClick")({}) })
    await settled()
    expect(requested('discussions.create')).toMatchObject({ requirements: DEFAULT_DISCUSSION_REQUIREMENTS, requirementsDefault: false })
  })

  it('restores a discussion legacy default and preserves an old ambiguous stored default', async () => {
    const base = {
      id: '00000000-0000-4000-8000-000000000902', title: 'Old', topic: 'Old topic', projectPaths: [],
      members: [
        { id: '00000000-0000-4000-8000-000000000904', conversationId: '00000000-0000-4000-8000-000000000905', agent: 'claude' as const, model: null, effort: null, name: 'Ann', role: '', status: 'idle' as const, position: 0 },
        { id: '00000000-0000-4000-8000-000000000906', conversationId: '00000000-0000-4000-8000-000000000907', agent: 'codex' as const, model: null, effort: null, name: 'Bob', role: '', status: 'idle' as const, position: 1 }
      ], chairId: '00000000-0000-4000-8000-000000000904', format: 'roundtable' as const, maxRounds: 3, anonymous: false,
      state: 'done' as const, step: null, round: 1, lastRound: 1, pinnedAt: null, archivedAt: null, createdAt: 1, updatedAt: 1
    }
    const legacy = Discussion.parse(base)
    await mount(createElement(DiscussionDraft, { from: legacy }))
    await openRequirements()
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())

    act(() => { root?.unmount() })
    root = null
    useWindow.setState(useWindow.getInitialState(), true)
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    const ambiguous = Discussion.parse({ ...base, requirements: DEFAULT_DISCUSSION_REQUIREMENTS })
    await mount(createElement(DiscussionDraft, { from: ambiguous }))
    await openRequirements()
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    expect(valueOf(requirementsField())).not.toBe(defaultDiscussionRequirements())
    await act(async () => { handler(startButton(), 'onClick')({}) })
    await settled()
    expect(requested('discussions.create')).toMatchObject({ requirements: DEFAULT_DISCUSSION_REQUIREMENTS, requirementsDefault: false })
  })

  it('localizes a new config editor default, keeps edits, and submits provenance', async () => {
    await mount(createElement(PresetEditor, { preset: null, seed: null, onCancel: () => {}, onSaved: () => {} }))
    expect(page!.textContent).toContain('Format and rules')
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    await language('en')
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())

    const nameInput = elements(page!, (element) => element.nodeName === 'INPUT')[0]!
    await act(async () => { handler(nameInput, 'onChange')({ target: { value: 'English panel' } }) })
    const form = elements(page!, (element) => element.nodeName === 'FORM')[0]!
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
    await settled()
    expect(requested('discussionPresets.save')).toMatchObject({
      name: 'English panel', requirements: defaultDiscussionRequirements(), requirementsDefault: true
    })
  })

  it('restores a managed saved config default in the current locale and saves it as managed', async () => {
    const managed = { ...basePreset, requirements: 'Van a revoir les poids', requirementsDefault: true }
    await mount(createElement(PresetEditor, { preset: managed, seed: null, onCancel: () => {}, onSaved: () => {} }))
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    await language('en')
    expect(valueOf(requirementsField())).toBe(defaultDiscussionRequirements())
    const form = elements(page!, (element) => element.nodeName === 'FORM')[0]!
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
    await settled()
    expect(requested('discussionPresets.save')).toMatchObject({
      id: basePreset.id, requirements: defaultDiscussionRequirements(), requirementsDefault: true
    })
  })

  it('keeps an edited Chinese/multilingual saved config untouched through restore, locale changes and save', async () => {
    const text = '请用表格，Keep terms as-is.'
    const authored = { ...basePreset, requirements: text, requirementsDefault: false }
    await mount(createElement(PresetEditor, { preset: authored, seed: null, onCancel: () => {}, onSaved: () => {} }))
    expect(valueOf(requirementsField())).toBe(text)
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(text)
    await language('en')
    expect(valueOf(requirementsField())).toBe(text)
    const form = elements(page!, (element) => element.nodeName === 'FORM')[0]!
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
    await settled()
    expect(requested('discussionPresets.save')).toMatchObject({ id: basePreset.id, requirements: text, requirementsDefault: false })
  })

  it('keeps deliberately cleared saved rules through restore, locale changes and save', async () => {
    const cleared = { ...basePreset, requirements: '', requirementsDefault: false }
    await mount(createElement(PresetEditor, { preset: cleared, seed: null, onCancel: () => {}, onSaved: () => {} }))
    expect(valueOf(requirementsField())).toBe('')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe('')
    await language('pt-BR')
    expect(valueOf(requirementsField())).toBe('')
    await language('en')
    expect(valueOf(requirementsField())).toBe('')
    const form = elements(page!, (element) => element.nodeName === 'FORM')[0]!
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
    await settled()
    expect(requested('discussionPresets.save')).toMatchObject({ id: basePreset.id, requirements: '', requirementsDefault: false })
  })

  it('localizes every built-in preset in the draft editor across English, Chinese and Portuguese', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await choosePreset('concise')
    await language('pt-BR')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('concise'))
    expect(valueOf(requirementsField())).not.toMatch(/\p{Script=Han}/u)
    await language('en')
    for (const preset of DISCUSSION_REQUIREMENT_PRESETS) {
      await choosePreset(preset.id)
      for (const locale of ['en', 'zh-CN', 'pt-BR'] as const) {
        await language(locale)
        const shown = valueOf(requirementsField())
        expect(shown, `${preset.id} ${locale}`).toBe(discussionRequirementPresetText(preset.id))
        if (locale !== 'zh-CN') expect(shown, `${preset.id} ${locale}`).not.toMatch(/\p{Script=Han}/u)
      }
      await language('en')
      expect(valueOf(requirementsField()).split('\n'), `${preset.id} lines`).toHaveLength(preset.id === 'deep' ? 4 : preset.id === 'concise' ? 2 : 3)
    }
    await choosePreset('deep')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    expect(valueOf(requirementsField())).toContain('counterexamples')
  })

  it('edits, clears and reselects In-depth analysis in the draft and submits the exact localized rules', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await choosePreset('deep')
    await language('en')
    const english = discussionRequirementPresetText('deep')
    expect(valueOf(requirementsField()).split('\n')).toHaveLength(4)
    expect(valueOf(requirementsField())).toBe(english)
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    expect(valueOf(requirementsField())).not.toBe(english)
    await language('en')
    await changeRequirements('My own four\nlines stay\nas authored\nfor every locale.')
    await language('pt-BR')
    expect(valueOf(requirementsField())).toBe('My own four\nlines stay\nas authored\nfor every locale.')
    await language('en')
    await act(async () => { handler(startButton(), 'onClick')({}) })
    await settled()
    const authored = requested('discussions.create')
    expect(authored).toMatchObject({ requirements: 'My own four\nlines stay\nas authored\nfor every locale.', requirementsDefault: false })
    expect(authored).not.toHaveProperty('requirementsPreset')

    // Clearing stays empty and authored, then explicitly picking In-depth analysis restores managed behavior.
    await act(async () => { root?.unmount() })
    root = null
    frames.length = 0
    useWindow.setState(useWindow.getInitialState(), true)
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await changeRequirements('')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe('')
    await choosePreset('deep')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    await language('pt-BR')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    await act(async () => { handler(startButton(), 'onClick')({}) })
    await settled()
    expect(requested('discussions.create')).toMatchObject({
      requirements: discussionRequirementPresetText('deep'), requirementsDefault: false, requirementsPreset: 'deep'
    })
  })

  it('localizes In-depth analysis in the config editor, saves provenance and restores it in another locale', async () => {
    await mount(createElement(PresetEditor, { preset: null, seed: null, onCancel: () => {}, onSaved: () => {} }))
    await choosePreset('deep')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    expect(valueOf(requirementsField()).split('\n')).toHaveLength(4)
    expect(valueOf(requirementsField())).not.toMatch(/\p{Script=Han}/u)
    await language('zh-CN')
    const chineseDeep = ['- 根据问题需要充分展开，不限制篇幅。', '- 给出论据与证据；引用项目代码时注明文件和行号。', '- 主动检查反例、边界条件与替代解释，明确不确定性。', '- 总结关键结论、分歧和仍需验证的问题。'].join('\n')
    expect(valueOf(requirementsField())).toBe(chineseDeep)
    await language('pt-BR')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    expect(valueOf(requirementsField())).not.toMatch(/\p{Script=Han}/u)
    await language('en')
    const nameInput = elements(page!, (element) => element.nodeName === 'INPUT')[0]!
    await act(async () => { handler(nameInput, 'onChange')({ target: { value: 'Deep review' } }) })
    const form = elements(page!, (element) => element.nodeName === 'FORM')[0]!
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
    await settled()
    const savedRequest = requested('discussionPresets.save')
    expect(savedRequest).toMatchObject({
      name: 'Deep review', requirements: discussionRequirementPresetText('deep'), requirementsDefault: false, requirementsPreset: 'deep'
    })
    const saved = DiscussionPreset.parse({ ...savedRequest, id: '00000000-0000-4000-8000-000000000999', createdAt: 1, updatedAt: 2 })
    await act(async () => { root?.unmount() })
    root = null
    await language('pt-BR')
    await mount(createElement(PresetEditor, { preset: saved, seed: null, onCancel: () => {}, onSaved: () => {} }))
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(chineseDeep)
    await language('en')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
  })

  it('does not guess provenance from legacy text equal to Concise until the built-in is explicitly reselected', async () => {
    const legacyText = discussionRequirementPresetText('concise')
    const legacy = { ...basePreset, requirements: legacyText, requirementsDefault: undefined, requirementsPreset: undefined }
    await mount(createElement(PresetEditor, { preset: legacy, seed: null, onCancel: () => {}, onSaved: () => {} }))
    expect(valueOf(requirementsField())).toBe(legacyText)
    expect(page!.textContent).toContain('Custom')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(legacyText)
    await choosePreset('concise')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('concise'))
    await language('en')
    expect(valueOf(requirementsField())).toBe(legacyText)
    const form = elements(page!, (element) => element.nodeName === 'FORM')[0]!
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
    await settled()
    expect(requested('discussionPresets.save')).toMatchObject({
      requirements: legacyText, requirementsDefault: true, requirementsPreset: 'concise'
    })
  })

  it('submits the Chinese four-line In-depth analysis with its managed provenance', async () => {
    setLocale('zh-CN')
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await choosePreset('deep')
    const chineseDeep = [
      '- 根据问题需要充分展开，不限制篇幅。',
      '- 给出论据与证据；引用项目代码时注明文件和行号。',
      '- 主动检查反例、边界条件与替代解释，明确不确定性。',
      '- 总结关键结论、分歧和仍需验证的问题。'
    ].join('\n')
    expect(valueOf(requirementsField())).toBe(chineseDeep)
    await act(async () => { handler(startButton(), 'onClick')({}) })
    await settled()
    expect(requested('discussions.create')).toMatchObject({
      requirements: chineseDeep, requirementsDefault: false, requirementsPreset: 'deep'
    })
  })

  it('keeps a legacy draft text equal to Concise authored until Concise is explicitly picked', async () => {
    const legacyText = discussionRequirementPresetText('concise')
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, {
      from: null,
      preset: { ...basePreset, requirements: legacyText, requirementsDefault: undefined, requirementsPreset: undefined }
    }))
    await openRequirements()
    expect(valueOf(requirementsField())).toBe(legacyText)
    expect(page!.textContent).toContain('Requirements: custom')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(legacyText)
    await choosePreset('concise')
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    await language('en')
    expect(valueOf(requirementsField())).toBe(legacyText)
    await act(async () => { handler(startButton(), 'onClick')({}) })
    await settled()
    expect(requested('discussions.create')).toMatchObject({
      requirements: legacyText, requirementsDefault: true, requirementsPreset: 'concise'
    })
  })

  it('keeps a managed Relay named after switching to review and across locale switches, without offering it there', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await choosePreset('relay')
    await language('en')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('relay'))
    expect(presetTrigger().textContent).toBe(presetLabel('relay'))

    const reviewCard = elements(page!, (element) => element.nodeName === 'BUTTON' && element.getAttribute('role') === 'radio'
      && element.textContent.includes(DISCUSSION_FORMATS.review.label))[0]
    if (!reviewCard) throw new Error('no review format card')
    await act(async () => { handler(reviewCard, 'onClick')({}) })

    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('relay'))
    for (const locale of ['en', 'zh-CN', 'pt-BR'] as const) {
      await language(locale)
      expect(valueOf(requirementsField()), `relay text ${locale}`).toBe(discussionRequirementPresetText('relay'))
      expect(presetTrigger().textContent, `relay name ${locale}`).toBe(presetLabel('relay'))
      expect(presetTrigger().textContent).not.toMatch(/^(Custom|自定义|Personalizado)$/)
      await act(async () => { handler(presetTrigger(), 'onClick')({}) })
      const options = elements(testDocument.body, (element) => element.getAttribute('role') === 'menuitemradio').map((element) => element.textContent)
      expect(options.join(' '), `eligible choices ${locale}`).toContain(presetLabel('compare'))
      expect(options.join(' '), `eligible choices ${locale}`).toContain(presetLabel('deep'))
      expect(options.join(' '), `no relay choice ${locale}`).not.toContain(presetLabel('relay'))
      expect(options.join(' '), `no debate choice ${locale}`).not.toContain(presetLabel('debate'))
      await act(async () => { handler(presetTrigger(), 'onClick')({}) })
    }

    await language('en')
    await changeRequirements('Authored after review')
    expect(presetTrigger().textContent).toBe('Custom')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe('Authored after review')
    await changeRequirements('')
    await language('en')
    expect(valueOf(requirementsField())).toBe('')
  })

  it('restores a managed built-in choice when a draft is reopened', async () => {
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    await choosePreset('deep')
    await language('en')
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    await act(async () => { root?.unmount() })
    root = null
    await language('zh-CN')
    useWindow.setState(useWindow.getInitialState(), true)
    await mount(createElement(DiscussionDraft, { from: null, preset: null }))
    await openRequirements()
    expect(valueOf(requirementsField())).toBe(discussionRequirementPresetText('deep'))
    useWindow.setState({ conversationDraftCarry: { text: 'Discuss this', projects: [], agent: null, model: null } })
    await choosePreset('concise')
    await language('zh-CN')
    expect(valueOf(requirementsField())).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
  })
})
