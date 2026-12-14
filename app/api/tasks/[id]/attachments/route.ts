import type { NextRequest } from 'next/server'
import {
  requireWorkspace,
  bad,
  dbError,
  readJson,
  logActivity,
  ATTACHMENT_BUCKET,
  SIGNED_URL_SECONDS,
} from '@/lib/tasks-api'
import { isAttachmentPathFor, isUuid, MAX_ATTACHMENT_BYTES } from '@/lib/tasks'
import { taskAttachmentPath } from '@/lib/workspace'

export const dynamic = 'force-dynamic'

// Two-step upload so photos never pass through a Vercel Function (4.5 MB body
// limit):
//   POST { step: 'sign', filename, size }  → { path, token }  (client then calls
//        storage.uploadToSignedUrl(path, token, file) straight to Supabase)
//   POST { step: 'register', path, filename, mime, size, comment_id? } → row
export async function POST(req: NextRequest, ctx: RouteContext<'/api/tasks/[id]/attachments'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad task id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as Record<string, unknown> | null
  if (!body) return bad('Body required')

  const { data: task, error: tErr } = await supabase
    .from('tasks')
    .select('id')
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .maybeSingle()
  if (tErr) return dbError(tErr)
  if (!task) return bad('Task not found', 404)

  const filename = typeof body.filename === 'string' ? body.filename.slice(0, 255) : ''
  const size = typeof body.size === 'number' && Number.isFinite(body.size) ? Math.floor(body.size) : null
  if (!filename) return bad('filename is required')
  if (size !== null && (size < 0 || size > MAX_ATTACHMENT_BYTES)) return bad('File is too large (50 MB max)')

  if (body.step === 'sign') {
    const path = taskAttachmentPath(ws.id, id, filename)
    const { data, error } = await supabase.storage.from(ATTACHMENT_BUCKET).createSignedUploadUrl(path)
    if (error) return dbError(error, 'Could not start upload')
    return Response.json({ path: data.path, token: data.token })
  }

  if (body.step === 'register') {
    if (!isAttachmentPathFor(body.path, ws.id, id)) return bad('Bad storage path')
    if (body.comment_id != null && !isUuid(body.comment_id)) return bad('Bad comment id')
    const mime = typeof body.mime === 'string' ? body.mime.slice(0, 120) : null

    const { data, error } = await supabase
      .from('task_attachments')
      .insert({
        workspace_id: ws.id,
        task_id: id,
        comment_id: (body.comment_id as string | undefined) ?? null,
        storage_path: body.path,
        filename,
        mime,
        size,
        uploaded_by_member_id: ws.memberId,
      })
      .select('id, comment_id, storage_path, filename, mime, size, uploaded_by_member_id, created_at')
      .single()
    if (error) return dbError(error)

    const { data: signed } = await supabase.storage
      .from(ATTACHMENT_BUCKET)
      .createSignedUrl(data.storage_path, SIGNED_URL_SECONDS)
    await logActivity(r.ctx, id, 'attachment_added', { filename })
    const { storage_path: _p, ...rest } = data
    void _p
    return Response.json({ ...rest, url: signed?.signedUrl ?? null }, { status: 201 })
  }

  return bad("step must be 'sign' or 'register'")
}
