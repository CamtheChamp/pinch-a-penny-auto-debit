import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, logActivity, ATTACHMENT_BUCKET } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/tasks/attachments/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad attachment id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const { data: att, error } = await supabase
    .from('task_attachments')
    .select('id, task_id, storage_path, filename')
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .maybeSingle()
  if (error) return dbError(error)
  if (!att) return bad('Attachment not found', 404)

  const { error: rmErr } = await supabase.storage.from(ATTACHMENT_BUCKET).remove([att.storage_path])
  if (rmErr) return dbError(rmErr, 'Could not delete the file')
  const { error: delErr } = await supabase.from('task_attachments').delete().eq('workspace_id', ws.id).eq('id', id)
  if (delErr) return dbError(delErr)

  await logActivity(r.ctx, att.task_id, 'attachment_removed', { filename: att.filename })
  return new Response(null, { status: 204 })
}
