import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const BOT_CHATS_CLOSE_COMMAND_SPEC: CommandSpec = {
  path: ['bot', 'chats', 'close'],
  summary: "Close one or more of a bot's side chats without deleting their history",
  usage:
    'orca bot chats close <chat-id>... [--bot <name>] [--force] [--json]\n       orca bot chats close [--file <path|->] [--stdin] [--bot <name>] [--force] [--json]',
  allowedFlags: [...GLOBAL_FLAGS, 'bot', 'chat', 'file', 'stdin', 'force'],
  booleanFlags: ['stdin', 'force'],
  repeatableFlags: ['chat'],
  positionalArgs: ['chat'],
  variadicPositional: true,
  notes: [
    'A bot lives on the computer that runs the command, in ~/.orca/bots/<name>.',
    'Closes each named side chat and hides its tab without deleting history. Closed chats leave `orca bot chats`, stay in `orca bot chats --all`, and can be reopened with `orca bot chats open <chat-id>`.',
    'Refuses to close a bot’s Home Chat (even with --force; use `orca bot new-chat` instead). Already-closed chats are skipped idempotently.',
    'By default refuses any chat with a live running agent, queued input, or unsettled runs; pass --force to close active chats anyway (active runs hand back to Home Chat).',
    'Pass IDs positionally, via repeated --chat, via --file <path> (- for stdin), or via --stdin (whitespace/newline separated, `#` comments ignored).'
  ],
  examples: [
    'orca bot chats close chat:orca_session_id:2f9e... --bot ranger',
    'orca bot chats close chat:orca_session_id:2f9e... chat:orca_session_id:8a1c... --bot ranger --json'
  ]
}
