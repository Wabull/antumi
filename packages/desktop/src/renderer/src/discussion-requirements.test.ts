import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_DISCUSSION_REQUIREMENTS, DISCUSSION_REQUIREMENT_PRESET_IDS, type DiscussionRequirementPreset } from '@antumi/protocol'
import { setLanguage, setLocale } from './i18n'
import { debateStances, defaultDiscussionRequirements, discussionRequirementPresetText, DISCUSSION_REQUIREMENT_PRESETS, managedRequirementPreset } from './discussion-requirements'

afterEach(() => setLocale('zh-CN'))

describe('discussion requirement presets', () => {
  it('localizes the default requirements while the Chinese default keeps its original text', () => {
    expect(defaultDiscussionRequirements()).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
    setLocale('en')
    const english = defaultDiscussionRequirements()
    expect(english).not.toMatch(/\p{Script=Han}/u)
    expect(english).toContain('600')
    expect(DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === 'concise')?.text).toBe(english)
    setLocale('zh-CN')
    expect(defaultDiscussionRequirements()).toBe(DEFAULT_DISCUSSION_REQUIREMENTS)
  })

  it('localizes every built-in preset, keeping the exact Chinese lines and four-line In-depth analysis', async () => {
    const expectedChinese: Record<DiscussionRequirementPreset, string[]> = {
      concise: DEFAULT_DISCUSSION_REQUIREMENTS.split('\n'),
      compare: [
        '- 列出主要可选方案，比较各自的收益、成本、风险和适用条件。',
        '- 区分已知事实与假设；不确定的地方明确说明。',
        '- 最后给出推荐方案、理由，以及需要进一步验证的问题。'
      ],
      deep: [
        '- 根据问题需要充分展开，不限制篇幅。',
        '- 给出论据与证据；引用项目代码时注明文件和行号。',
        '- 主动检查反例、边界条件与替代解释，明确不确定性。',
        '- 总结关键结论、分歧和仍需验证的问题。'
      ],
      debate: [
        '- 坚持被分配的立场，不因对方的论点改变立场。',
        '- 每次回应对方最新的论点并给出证据；引用项目代码时注明文件和行号。',
        '- 每次发言尽量控制在 600 字以内。'
      ],
      relay: [
        '- 从第 2 轮起，在别人已有内容的基础上补充，不重复已经说过的点。',
        '- 直接写出补充的内容和别人遗漏的地方，少做评价。',
        '- 每次发言尽量控制在 600 字以内。'
      ]
    }
    for (const id of DISCUSSION_REQUIREMENT_PRESET_IDS) {
      expect(discussionRequirementPresetText(id).split('\n'), `zh ${id}`).toEqual(expectedChinese[id])
    }
    setLocale('en')
    const english = Object.fromEntries(DISCUSSION_REQUIREMENT_PRESET_IDS.map((id) => [id, discussionRequirementPresetText(id)])) as Record<DiscussionRequirementPreset, string>
    for (const id of DISCUSSION_REQUIREMENT_PRESET_IDS) {
      expect(english[id], `en ${id}`).not.toMatch(/\p{Script=Han}/u)
      expect(DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === id)?.text).toBe(english[id])
    }
    expect(english.deep.split('\n')).toHaveLength(4)
    expect(english.deep).toContain('file and line numbers')
    expect(english.deep).toContain('counterexamples')
    expect(english.deep).toContain('uncertainties')
    expect(english.compare.split('\n')).toHaveLength(3)
    expect(english.debate.split('\n')).toHaveLength(3)
    expect(english.relay.split('\n')).toHaveLength(3)

    await setLanguage('pt-BR')
    for (const id of DISCUSSION_REQUIREMENT_PRESET_IDS) {
      const text = discussionRequirementPresetText(id)
      expect(text, `pt ${id}`).not.toMatch(/\p{Script=Han}/u)
      expect(text.length, `pt ${id}`).toBeGreaterThan(30)
    }
    expect(discussionRequirementPresetText('deep').split('\n')).toHaveLength(4)
    setLocale('zh-CN')
  })

  it('takes managed provenance only from provenance fields, never from equal text', () => {
    expect(managedRequirementPreset({})).toBeNull()
    expect(managedRequirementPreset({ requirementsDefault: false })).toBeNull()
    expect(managedRequirementPreset({ requirementsDefault: true })).toBe('concise')
    expect(managedRequirementPreset({ requirementsDefault: true, requirementsPreset: 'deep' })).toBe('deep')
    expect(managedRequirementPreset({ requirementsPreset: 'compare' })).toBe('compare')
  })

  it('sets a debate on fixed sides, with the last of three or more judging and chairing', () => {
    const three = debateStances(3)
    expect(three.roles.map((role) => role.slice(0, 2))).toEqual(['正方', '反方', '裁判'])
    expect(three.chair).toBe(2)
    expect(debateStances(4).roles.map((role) => role.slice(0, 2))).toEqual(['正方', '反方', '正方', '裁判'])
    expect(debateStances(2)).toMatchObject({ chair: 0 })
    expect(debateStances(2).roles.map((role) => role.slice(0, 2))).toEqual(['正方', '反方'])
  })

  it('keeps debate and relay to the round table, and has only the debate set stances', () => {
    const roundtableOnly = DISCUSSION_REQUIREMENT_PRESETS.filter((preset) => preset.roundtable).map((preset) => preset.id)
    expect(roundtableOnly).toEqual(['debate', 'relay'])
    expect(DISCUSSION_REQUIREMENT_PRESETS.filter((preset) => preset.stances).map((preset) => preset.id)).toEqual(['debate'])
    expect(DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === 'relay')?.text).toContain('在别人已有内容的基础上补充')
  })
})
