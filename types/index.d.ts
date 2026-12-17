// MoonDragon's state contract: every value the mod keeps in $.state.

export type Motion = 'full' | 'calm' | 'still'

export type Prefs = {
  /** Theme and dashboard on. Off restores the app's own look. */
  isOn: boolean
  /** Backdrop motion: full, calm (slower, smaller drift) or still. */
  motion: Motion
  /** How strongly the backdrop is veiled behind the app: 0 (clear) to 3 (darkest). */
  dim: number
  /** Compact dashboard hides the art cards and the expandable details. */
  isCompact: boolean
  /** The one-line summary above the prompt. */
  showBand: boolean
  showSessions: boolean
  showUsage: boolean
  showIndicators: boolean
  /** Open the dashboard as a widget when a session starts. */
  autoOpen: boolean
  /** Refresh the recent-sessions list on a timer while the dashboard is open. */
  autoRefresh: boolean
}

export type RateWindow = { kind: string; percentUsed: number; resetsAt?: string }

export type UsageSnap = {
  tokens?: number
  window: number
  percent?: number
  rateLimits: RateWindow[]
  /** Auto-compaction threshold in tokens, from the engine's context breakdown. */
  threshold?: number
  isAutoCompactEnabled?: boolean
  /** The window the breakdown measures against (may be smaller than `window`). */
  compactWindow?: number
  categories?: { name: string; tokens: number; kind: string }[]
  measuredAt: number
  breakdownAt?: number
}

export type Live = {
  status: 'busy' | 'waiting' | 'idle' | 'unknown'
  waitingFor?: string
  model?: string
  lastTurnFailed?: boolean
}

export type TaskItem = { id: string; subject: string; status: string }

export type TestRun = {
  command: string
  isPassed: boolean
  at: number
  passed?: number
  failed?: number
}

export type Work = {
  toolCalls: number
  turns: number
  /** Tasks the session tracks, from TodoWrite or TaskCreate/TaskUpdate calls. */
  tasks: TaskItem[]
  tasksSource?: 'todo' | 'task'
  lastTest?: TestRun
  compactions: number
  lastCompactAt?: number
  lastCompactBefore?: number
  lastCompactAfter?: number
  rippleAt?: number
}

export type GitSnap = {
  isRepo: boolean
  branch?: string
  ahead?: number
  behind?: number
  hasUpstream?: boolean
  added: number
  modified: number
  deleted: number
  untracked: number
  linesAdded: number
  linesRemoved: number
  at: number
  error?: string
}

export type SessionCard = {
  id: string
  title: string
  project: string
  branch?: string
  lastActive: number
  isCurrent: boolean
  portrait: string
}

export type AgentSnap = { id: string; label: string; status: string }

export type View = {
  isSettings: boolean
  open: string[]
}

declare module 'claude-code' {
  interface PluginState {
    moondragon: {
      prefs: Shaped<Prefs>
      usage: Shaped<UsageSnap | null>
      live: Shaped<Live>
      work: Shaped<Work>
      git: Shaped<GitSnap | null>
      sessions: Shaped<SessionCard[] | null>
      agents: Shaped<AgentSnap[]>
      view: Shaped<View>
    }
  }
}
