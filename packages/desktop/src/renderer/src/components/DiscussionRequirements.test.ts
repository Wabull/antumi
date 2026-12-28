import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_DISCUSSION_REQUIREMENTS, MAX_DISCUSSION_REQUIREMENTS } from '@antumi/protocol'
import { DiscussionRequirements } from './DiscussionRequirements'
import { defaultDiscussionRequirements, DISCUSSION_REQUIREMENT_PRESETS } from '../discussion-requirements'
import { setLocale } from '../i18n'
import { renderToStaticMarkup } from '../test-host'

const render = (value: string, preset: 'concise' | 'compare' | 'deep' | 'debate' | 'relay' | null = null, roundtable = false) =>
  renderToStaticMarkup(createElement(DiscussionRequirements, { value, preset, onChange: () => {}, roundtable }))

afterEach(() => setLocale('zh-CN'))

describe('discussion requirements field', () => {
  it('shows the localized managed default in English', () => {
    setLocale('en')
    const html = render(defaultDiscussionRequirements(), 'concise')
    expect(html).toContain('Be specific and give reasons')
    expect(html).toContain('600 characters')
    expect(html).not.toMatch(/\p{Script=Han}/u)
  })

  it('makes the shared defaults editable without a title or signature restriction', () => {
    const html = render(DEFAULT_DISCUSSION_REQUIREMENTS, 'concise')
    expect(html).toContain('简洁讨论')
    expect(html).toContain('600 字')
    expect(html).toContain(`maxLength="${MAX_DISCUSSION_REQUIREMENTS}"`)
    expect(html).not.toContain('不要写标题或署名')
  })

  it('shows custom or empty content without reapplying a preset, even when text equals one', () => {
    expect(render('请使用标题和表格')).toContain('自定义')
    expect(render('请使用标题和表格')).not.toContain('600 字')
    expect(render('')).toContain('使用预设')
    expect(render('')).not.toContain('600 字')
    expect(render('')).toContain('清空后不加额外要求')
    expect(render(DEFAULT_DISCUSSION_REQUIREMENTS)).toContain('自定义')
    expect(render(DEFAULT_DISCUSSION_REQUIREMENTS, 'concise')).not.toContain('使用预设：自定义')
  })

  it("names a debate's requirements as such only where a round table can take them", () => {
    const debate = DISCUSSION_REQUIREMENT_PRESETS.find((preset) => preset.id === 'debate')?.text ?? ''
    expect(render(debate, 'debate', true)).toContain('正反辩论')
    // A managed round-table preset stays named when another format filters it from the choices.
    expect(render(debate, 'debate')).toContain('正反辩论')
    expect(render(debate, 'debate')).not.toContain('使用预设：自定义')
    expect(render(debate)).toContain('自定义')
    expect(render(debate, 'debate')).not.toContain('role="menuitemradio"')
  })
})

