'use client'

import type { DragEvent } from 'react'
import { dueStatus, formatDue } from '@/lib/tasks'
import { useTasks } from './context'
import type { TaskItem } from './types'
import { Avatar, CheckCircle, Icon, icons } from './ui'

const DUE_COLORS: Record<string, string> = {
  overdue: 'text-red-700 font-medium',
  today: 'text-green-700 font-medium',
  tomorrow: 'text-amber-700',
  this_week: 'text-gray-700',
  later: 'text-gray-500',
}

export interface TaskRowProps {
  task: TaskItem
  subtaskCount?: number
  showProject?: boolean
  busy?: boolean
  onToggle: (task: TaskItem) => void
  draggable?: boolean
  onDragStart?: (e: DragEvent, task: TaskItem) => void
  onDragOver?: (e: DragEvent, task: TaskItem) => void
  onDrop?: (e: DragEvent, task: TaskItem) => void
  dropHint?: boolean
}

export default function TaskRow({
  task,
  subtaskCount = 0,
  showProject,
  busy,
  onToggle,
  draggable,
  onDragStart,
  onDragOver,
  onDrop,
  dropHint,
}: TaskRowProps) {
  const { openTask, memberById, projectById, today } = useTasks()
  const done = !!task.completed_at
  const status = done ? null : dueStatus(task.due_on, today)
  const assignee = task.assignee_member_id ? memberById.get(task.assignee_member_id) : null

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={draggable}
      onDragStart={(e) => onDragStart?.(e, task)}
      onDragOver={(e) => onDragOver?.(e, task)}
      onDrop={(e) => onDrop?.(e, task)}
      onClick={() => openTask(task.id)}
      onKeyDown={(e) => e.key === 'Enter' && openTask(task.id)}
      className={`flex items-start gap-3 px-3 py-2.5 bg-white border-b border-gray-100 last:border-b-0 cursor-pointer hover:bg-gray-50 focus:outline-none focus:bg-blue-50 ${
        dropHint ? 'border-t-2 border-t-blue-600' : ''
      }`}
    >
      <CheckCircle done={done} busy={busy} onClick={() => onToggle(task)} />
      <div className="flex-1 min-w-0">
        <div className={`text-sm break-words line-clamp-2 ${done ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
          {task.is_pinned && (
            <span title="Pinned" className="inline-block align-[-2px] mr-1 text-amber-700">
              <Icon className="w-3.5 h-3.5">{icons.pin}</Icon>
            </span>
          )}
          {task.title || <span className="text-gray-400">Untitled task</span>}
        </div>
        {(showProject || task.parent_task_id) && (
          <div className="text-xs text-gray-500 truncate">
            {task.parent_task_id && 'Subtask · '}
            {showProject && ((task.project_id && projectById.get(task.project_id)?.name) ?? 'No project')}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2.5 shrink-0 text-xs text-gray-500 pt-0.5">
        {subtaskCount > 0 && (
          <span className="flex items-center gap-0.5" title={`${subtaskCount} open subtasks`}>
            <Icon className="w-3.5 h-3.5">{icons.subtask}</Icon>
            {subtaskCount}
          </span>
        )}
        {!!task.comment_count && (
          <span className="hidden sm:flex items-center gap-0.5" title="Comments">
            <Icon className="w-3.5 h-3.5">{icons.comment}</Icon>
            {task.comment_count}
          </span>
        )}
        {!!task.attachment_count && (
          <span className="hidden sm:flex items-center gap-0.5" title="Attachments">
            <Icon className="w-3.5 h-3.5">{icons.clip}</Icon>
            {task.attachment_count}
          </span>
        )}
        {task.recurrence && (
          <span title="Repeats">
            <Icon className="w-3.5 h-3.5">{icons.repeat}</Icon>
          </span>
        )}
        {task.due_on && !done && <span className={DUE_COLORS[status ?? 'later']}>{formatDue(task.due_on, today)}</span>}
        {assignee && <Avatar member={assignee} />}
      </div>
    </div>
  )
}
