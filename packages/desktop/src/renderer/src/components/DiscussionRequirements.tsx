import { t } from '../i18n'
import { useId } from 'react'
import { MAX_DISCUSSION_REQUIREMENTS, type DiscussionRequirementPreset } from '@antumi/protocol'
import { DISCUSSION_REQUIREMENT_PRESETS } from '../discussion-requirements'
import { ChatPicker } from './ChatPicker'

// roundtable: the round table's own styles (debate, relay) are offered too. preset is the managed
// built-in choice, never guessed from value: equal custom text stays custom until picked. onPreset
// tells the caller which built-in was picked, including for one that also sets stances.
export function DiscussionRequirements({ value, onChange, disabled = false, roundtable = false, onPreset, preset = null }: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  roundtable?: boolean
  onPreset?: (id: DiscussionRequirementPreset) => void
  preset?: DiscussionRequirementPreset | null
}) {
  const id = useId()
  const presets = DISCUSSION_REQUIREMENT_PRESETS.filter((each) => roundtable || !each.roundtable)
  const active = preset ? DISCUSSION_REQUIREMENT_PRESETS.find((each) => each.id === preset) : undefined
  const selected = active && presets.some((each) => each.id === active.id) ? active.id : null
  // A managed round-table preset that another format filters out stays named here, without being
  // offered as a choice in that format.
  const placeholder = active ? active.label : value ? t('DiscussionRequirements.custom') : t('DiscussionRequirements.usePreset')
  return (
    <div className="discussion-draft-field">
      <div className="discussion-draft-requirements-head">
        <label htmlFor={id}>{t('DiscussionRequirements.discussionRequirementsOptional')}</label>
        <ChatPicker
          label={t('DiscussionRequirements.usePreset')}
          value={selected}
          placeholder={placeholder}
          size="large"
          placement="below"
          disabled={disabled}
          title={t('DiscussionRequirements.choosingAPresetReplacesTheContentBelowYou')}
          options={presets.map((preset) => ({ value: preset.id, label: preset.label, description: preset.description }))}
          onChange={(chosen) => {
            const picked = presets.find((each) => each.id === chosen)
            if (!picked) return
            onChange(picked.text)
            onPreset?.(picked.id)
          }}
        />
      </div>
      <textarea
        id={id}
        className="discussion-draft-requirements"
        rows={4}
        maxLength={MAX_DISCUSSION_REQUIREMENTS}
        value={value}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        placeholder={t('DiscussionRequirements.sharedRequirementsForLengthStyleReasoningOrOutput')}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={`${id}-hint`} className="discussion-draft-requirements-hint muted">{t('DiscussionRequirements.appliesToEveryMemberEveryRoundAndThe')}</p>
    </div>
  )
}
