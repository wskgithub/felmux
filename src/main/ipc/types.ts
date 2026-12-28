import type { TermInfo } from '../terminal/tmux'

export type CreateTerm = (profileId: string, cwd?: unknown) => Promise<TermInfo>
