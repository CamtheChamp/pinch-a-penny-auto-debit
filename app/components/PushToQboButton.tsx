'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

interface LineItem {
  treatment: string
  is_carry_forward: boolean
  qbo_account_id: string | null
}

interface CustomerTotal {
  open_amount_match: boolean | null
  discount_match: boolean | null
  net_amount_match: boolean | null
  net_amount_due: number | null
}

interface ReportData {
  upload: { status: string }
  lineItems: LineItem[]
  customerTotal: CustomerTotal | null
  prerequisiteDate: string | null
  prerequisiteMet: boolean
  prerequisiteCycleDetected: boolean
}

export default function PushToQboButton({ uploadId }: { uploadId: string }) {
  const router = useRouter()
  const [ready, setReady] = useState<boolean | null>(null)
  const [alreadyPushed, setAlreadyPushed] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/reports/${uploadId}`)
      .then((r) => r.json())
      .then((data: ReportData) => {
        if (cancelled) return
        setAlreadyPushed(data.upload.status === 'pushed')
        const netAmountDue = data.customerTotal?.net_amount_due ?? null
        const hasBankCharge = netAmountDue !== null && netAmountDue >= 0
        const validationOk = !!(
          data.customerTotal?.open_amount_match &&
          data.customerTotal?.discount_match &&
          data.customerTotal?.net_amount_match
        )
        const hasUnmapped = data.lineItems.some(
          (i) => i.treatment !== 'ignore' && !i.is_carry_forward && !i.qbo_account_id
        )
        setReady(hasBankCharge && validationOk && data.prerequisiteMet && !data.prerequisiteCycleDetected && !hasUnmapped)
      })
      .catch(() => setReady(false))
    return () => { cancelled = true }
  }, [uploadId])

  function startConfirm(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    setError(null)
    setConfirming(true)
  }

  function cancelConfirm(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    setConfirming(false)
  }

  async function push(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    setConfirming(false)
    setPushing(true)
    setError(null)
    const previewRes = await fetch(`/api/qbo/preview/${uploadId}`)
    if (!previewRes.ok) {
      const json = await previewRes.json().catch(() => ({}))
      setError(json.error ?? 'Preview failed')
      setPushing(false)
      return
    }
    const pushRes = await fetch(`/api/qbo/push/${uploadId}`, { method: 'POST' })
    const json = await pushRes.json()
    if (!pushRes.ok) {
      setError(json.error ?? 'Push failed')
      setPushing(false)
      return
    }
    setPushing(false)
    setAlreadyPushed(true)
    router.refresh()
  }

  if (ready === null || !ready) {
    return alreadyPushed
      ? <span className="bg-purple-100 text-purple-700 text-xs px-2 py-0.5 rounded-full">Pushed</span>
      : null
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {confirming ? (
        <div
          data-testid="qbo-push-confirm-prompt"
          className="flex flex-col items-end gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2"
        >
          <span className="text-amber-900 text-xs max-w-56 text-right">
            {alreadyPushed
              ? 'Update the existing Journal Entry in QuickBooks? This edits the transaction already posted there.'
              : 'Push this Journal Entry to QuickBooks? This creates a real transaction.'}
          </span>
          <div className="flex gap-2">
            <button
              onClick={cancelConfirm}
              data-testid="qbo-push-cancel"
              className="text-xs px-3 py-1 rounded-full border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              onClick={push}
              data-testid="qbo-push-confirm"
              className={`text-white text-xs px-3 py-1 rounded-full whitespace-nowrap ${
                alreadyPushed ? 'bg-purple-600 hover:bg-purple-700' : 'bg-green-600 hover:bg-green-700'
              }`}
            >
              {alreadyPushed ? 'Confirm re-push' : 'Confirm push'}
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={startConfirm}
          disabled={pushing}
          data-testid="qbo-push"
          className={`text-white text-xs px-3 py-1 rounded-full disabled:opacity-50 whitespace-nowrap ${
            alreadyPushed ? 'bg-purple-600 hover:bg-purple-700' : 'bg-green-600 hover:bg-green-700'
          }`}
        >
          {pushing
            ? (alreadyPushed ? 'Updating…' : 'Pushing…')
            : (alreadyPushed ? 'Re-push to QuickBooks' : 'Push to QuickBooks')}
        </button>
      )}
      {error && <span className="text-red-600 text-xs max-w-48 text-right">{error}</span>}
    </div>
  )
}
