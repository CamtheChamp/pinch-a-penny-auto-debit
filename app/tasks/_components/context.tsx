'use client'

import { createContext, useContext } from 'react'
import type { Member, Project, WorkspaceInfo } from './types'

export interface TasksContextValue {
  workspace: WorkspaceInfo
  members: Member[]
  memberById: Map<string, Member>
  projects: Project[]
  projectById: Map<string, Project>
  today: string
  /** Open the task panel (null closes it). */
  openTask: (id: string | null) => void
  /** Bumped whenever a task changes, so lists reload. */
  version: number
  refresh: () => void
  reloadWorkspace: () => Promise<void>
}

export const TasksContext = createContext<TasksContextValue | null>(null)

export function useTasks(): TasksContextValue {
  const ctx = useContext(TasksContext)
  if (!ctx) throw new Error('useTasks outside TasksApp')
  return ctx
}
