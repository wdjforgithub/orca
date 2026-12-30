import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const CHAT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['chat', 'trae'],
    summary: 'Manage a running TRAE chat’s native queue and background tasks',
    rootHelp: { section: 'Chats' },
    usage:
      'orca chat trae --session <id> --action <queue|add|update|delete|reorder|background|tasks|stop|usage> [--id <id>] [--text <message>] [--cursor <cursor>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'action', 'id', 'text', 'cursor'],
    notes: [
      'queue lists native TRAE messages. Pass the next cursor to read another page. add and update take --text. update replaces the entire input.',
      'update and delete take a queued submission --id. reorder takes all queued ids, comma-separated in the desired order.',
      'background moves the current turn to the background. tasks lists process ids. stop requires a process --id.'
    ],
    examples: [
      'orca chat trae --session <sessionId> --action queue',
      'orca chat trae --session <sessionId> --action reorder --id second,first'
    ]
  },
  {
    path: ['chat', 'rename'],
    summary: 'Rename a chat tab',
    rootHelp: { section: 'Chats' },
    usage: 'orca chat rename [--session <id>] --name <text> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'name'],
    notes: [
      '--session takes the chat session id `orca agent launch` prints, the `orca_session_id:` ID `orca agent list` prints, or a copied chat tab ID. Run inside a chat, it defaults to that chat; with --environment it is required.',
      'The name shows in the tab, the sidebar, Session History and on paired phones, the same as renaming the tab by hand.'
    ],
    examples: [
      'orca chat rename --name "Migrate auth to OAuth"',
      'orca chat rename --session <sessionId> --name "Release notes" --json'
    ]
  }
]
