import type { RecurrenceRule } from '@/lib/recurrence'

export type Role = 'owner' | 'admin' | 'member'

export interface Member {
  id: string
  display_name: string
  email: string | null
  role: Role
  active: boolean
  signed_up: boolean
}

export interface Project {
  id: string
  name: string
  color: string | null
  archived: boolean
  position: number
}

export interface Section {
  id: string
  name: string
  position: number
}

export interface TaskItem {
  id: string
  project_id: string | null
  section_id: string | null
  parent_task_id: string | null
  title: string
  assignee_member_id: string | null
  due_on: string | null
  completed_at: string | null
  completed_by_member_id: string | null
  recurrence: RecurrenceRule | null
  is_pinned: boolean
  position: number
  created_at: string
  updated_at: string
  comment_count?: number
  attachment_count?: number
  matched?: 'task' | 'title' | 'notes' | 'comment' | null
}

export interface TaskFull extends TaskItem {
  workspace_id: string
  notes: string | null
  created_by_member_id: string | null
}

export interface Comment {
  id: string
  author_member_id: string | null
  body: string
  created_at: string
  updated_at: string
}

export interface Attachment {
  id: string
  comment_id: string | null
  filename: string
  mime: string | null
  size: number | null
  uploaded_by_member_id: string | null
  created_at: string
  url: string | null
}

export interface Activity {
  id: string
  actor_member_id: string | null
  kind: string
  payload: Record<string, unknown> | null
  created_at: string
}

export interface TaskDetailData {
  task: TaskFull
  parent: { id: string; title: string } | null
  sections: Section[]
  subtasks: TaskItem[]
  comments: Comment[]
  attachments: Attachment[]
  followers: string[]
  activity: Activity[]
}

export interface WorkspaceInfo {
  id: string
  name: string
  memberId: string
  role: Role
  displayName: string
}
