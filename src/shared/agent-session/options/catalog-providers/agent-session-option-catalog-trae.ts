import { agentChoiceCliApply } from '../../../agent-launch/choices/agent-choice-cli-apply'
import { parseTraeModelList } from '../model-catalog/trae-model-list-probe'
import type { AgentSessionOptionCatalog, CatalogOption } from './agent-session-option-catalog-types'

// Levels `traecli models` advertises across its reasoning-capable models.
export const TRAE_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const TRAE_EFFORT_LABELS: Record<(typeof TRAE_EFFORT_LEVELS)[number], string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max'
}

// Trae has no --effort flag; reasoning effort is the model_reasoning_effort config key.
const TRAE_EFFORT: CatalogOption = {
  id: 'effort',
  label: 'Reasoning effort',
  category: 'thought_level',
  kind: {
    type: 'select',
    choices: TRAE_EFFORT_LEVELS.map((value) => ({ value, label: TRAE_EFFORT_LABELS[value] })),
    defaultValue: ''
  },
  apply: {
    ...agentChoiceCliApply(
      'trae',
      [
        {
          kind: 'config',
          names: ['-c', '--config'],
          key: 'model_reasoning_effort',
          lift: 'codex-bare-string'
        }
      ],
      '-c'
    ),
    midSession: { kind: 'unsupported' }
  }
}

export const TRAE_SESSION_OPTION_CATALOG: AgentSessionOptionCatalog = {
  supportsWorkerLaunchPreferences: true,
  models: [],
  modelApply: {
    ...agentChoiceCliApply(
      'trae',
      [{ kind: 'value', names: ['-m', '--model'], lift: 'separate-and-long-equals' }],
      '-m'
    ),
    midSession: { kind: 'agent-picker', command: '/model' }
  },
  unknownModelOptions: [TRAE_EFFORT],
  listModels: {
    command: 'traecli models --json',
    parse: (stdout) =>
      parseTraeModelList(stdout).map((model) => ({ ...model, options: [TRAE_EFFORT] }))
  }
}
