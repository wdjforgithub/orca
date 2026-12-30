import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'

export type TraeHooksConfig = Record<string, unknown>

function hookEntries(definition: unknown): unknown[] {
  if (!isPlainObject(definition)) {
    return []
  }
  return Array.isArray(definition.hooks) ? definition.hooks : [definition]
}

function commandMatches(command: unknown, scriptFileName: string): boolean {
  return (
    typeof command === 'string' &&
    command.replaceAll('\\', '/').includes(`agent-hooks/${scriptFileName}`)
  )
}

function definitionHasManaged(definition: unknown, scriptFileName: string): boolean {
  return hookEntries(definition).some((hook) =>
    isPlainObject(hook) ? commandMatches(hook.command, scriptFileName) : false
  )
}

function stripManagedGroup(definition: unknown, scriptFileName: string): unknown | null {
  if (!isPlainObject(definition)) {
    return definition
  }
  if (!Array.isArray(definition.hooks)) {
    return commandMatches(definition.command, scriptFileName) ? null : definition
  }
  const hooks = definition.hooks.filter(
    (hook) => !(isPlainObject(hook) && commandMatches(hook.command, scriptFileName))
  )
  return hooks.length === 0 ? null : { ...definition, hooks }
}

export function traeManagedHookEvents(
  config: TraeHooksConfig,
  scriptFileName: string
): Set<string> {
  const hooks = isPlainObject(config.hooks) ? config.hooks : {}
  const found = new Set<string>()
  for (const [event, definitions] of Object.entries(hooks)) {
    if (
      Array.isArray(definitions) &&
      definitions.some((definition) => definitionHasManaged(definition, scriptFileName))
    ) {
      found.add(event)
    }
  }
  return found
}

export function applyTraeManagedHooks(
  config: TraeHooksConfig,
  events: readonly string[],
  command: string,
  scriptFileName: string
): TraeHooksConfig {
  const hooks = isPlainObject(config.hooks) ? { ...config.hooks } : {}
  for (const event of events) {
    const existing = Array.isArray(hooks[event]) ? [...hooks[event]] : []
    const cleaned = existing
      .map((definition) => stripManagedGroup(definition, scriptFileName))
      .filter((definition): definition is unknown => definition !== null)
    cleaned.push({ hooks: [{ type: 'command', command, timeout: 10 }] })
    hooks[event] = cleaned
  }
  return { ...config, hooks, version: typeof config.version === 'number' ? config.version : 1 }
}

export function removeTraeManagedHooks(
  config: TraeHooksConfig,
  scriptFileName: string
): { config: TraeHooksConfig; changed: boolean } {
  if (!isPlainObject(config.hooks)) {
    return { config, changed: false }
  }
  const hooks: Record<string, unknown> = {}
  let changed = false
  for (const [event, definitions] of Object.entries(config.hooks)) {
    if (!Array.isArray(definitions)) {
      hooks[event] = definitions
      continue
    }
    const cleaned = definitions
      .map((definition) => stripManagedGroup(definition, scriptFileName))
      .filter((definition): definition is unknown => definition !== null)
    if (cleaned.length !== definitions.length) {
      changed = true
    }
    if (cleaned.length > 0) {
      hooks[event] = cleaned
    }
  }
  return changed ? { config: { ...config, hooks }, changed: true } : { config, changed: false }
}
