import { describe, expect, it } from 'vitest'
import { parseTraeModelList } from './trae-model-list-probe'

describe('parseTraeModelList', () => {
  it('reads traecli models JSON into model capabilities and dedupes by name', () => {
    const models = parseTraeModelList(
      JSON.stringify([
        {
          name: 'Seed-2.2-Turbo',
          config_name: 'doubao-seed-2.2-turbo',
          description: 'support reasoning.',
          context_window: 256000
        },
        { name: 'Seed-2.2-Turbo', config_name: 'duplicate' },
        { config_name: 'missing-name' }
      ])
    )
    expect(models).toEqual([
      {
        id: 'Seed-2.2-Turbo',
        label: 'Seed-2.2-Turbo',
        description: 'support reasoning.',
        contextWindowTokens: 256000,
        resolvedModel: 'doubao-seed-2.2-turbo'
      }
    ])
    expect(parseTraeModelList('not json')).toEqual([])
  })
})
