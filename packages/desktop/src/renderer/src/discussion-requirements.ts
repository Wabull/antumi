import { localized, t } from './i18n'
import type { DiscussionRequirementPreset } from '@antumi/protocol'

// The shipped default follows the interface language while it is still managed by the editor.
export function defaultDiscussionRequirements(): string {
  return t('DiscussionRequirements.defaultRequirements')
}

// Built-in requirement text for a managed preset, in the current interface language.
export function discussionRequirementPresetText(id: DiscussionRequirementPreset): string {
  switch (id) {
    case 'concise': return defaultDiscussionRequirements()
    case 'compare': return t('DiscussionRequirements.compareRequirements')
    case 'deep': return t('DiscussionRequirements.deepRequirements')
    case 'debate': return t('DiscussionRequirements.debateRequirements')
    case 'relay': return t('DiscussionRequirements.relayRequirements')
  }
}

// Provenance only: equal text never makes a value managed. Rows saved before preset ids existed use
// the concise default when their legacy flag is set.
export function managedRequirementPreset(value: {
  requirementsDefault?: boolean
  requirementsPreset?: DiscussionRequirementPreset
}): DiscussionRequirementPreset | null {
  return value.requirementsPreset ?? (value.requirementsDefault === true ? 'concise' : null)
}

// Debate stances are sent to the agents as they are, so in Chinese whatever the interface.
const PRO = '正方：支持题目中的主张，全程坚持这一立场，回应反方的质疑。'
const CON = '反方：反对题目中的主张，全程坚持这一立场，指出正方的漏洞和风险。'
const JUDGE = '裁判：不站队，指出双方论证的强弱，总结时给出裁决和理由。'

// A debate's stances for `count` members: sides by turns, and with three or more the last judges
// and chairs; with two, each side argues and the first sums up.
export function debateStances(count: number): { roles: string[]; chair: number } {
  const judged = count >= 3
  const sides = Array.from({ length: judged ? count - 1 : count }, (_, index) => (index % 2 === 0 ? PRO : CON))
  return { roles: judged ? [...sides, JUDGE] : sides, chair: judged ? count - 1 : 0 }
}

// The styles a round table can take. Debate and relay are round tables too, with stances or a way
// of answering asked for: they promise nothing the rounds do not do. `stances`: the preset also
// sets the members' stances and the chair.
export const DISCUSSION_REQUIREMENT_PRESETS: readonly { id: DiscussionRequirementPreset; label: string; description: string; text: string; roundtable?: true; stances?: true }[] = localized(() => ([
  { id: 'concise', label: t('discussionRequirements.conciseDiscussion'), description: t('discussionRequirements.beSpecificExplainReasoningAndAimForUnder'), text: discussionRequirementPresetText('concise') },
  { id: 'compare', label: t('discussionRequirements.compareApproaches'), description: t('discussionRequirements.compareBenefitsCostsRisksAndApplicability'), text: discussionRequirementPresetText('compare') },
  { id: 'deep', label: t('discussionRequirements.inDepthAnalysis'), description: t('discussionRequirements.developArgumentsFullyWithEvidenceCounterexamplesAndUncertainty'), text: discussionRequirementPresetText('deep') },
  { id: 'debate', label: t('discussionRequirements.debate'), description: t('discussionRequirements.debateDescription'), roundtable: true, stances: true, text: discussionRequirementPresetText('debate') },
  { id: 'relay', label: t('discussionRequirements.relay'), description: t('discussionRequirements.relayDescription'), roundtable: true, text: discussionRequirementPresetText('relay') }
]))
