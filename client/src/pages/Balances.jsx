import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  cancelSettlement,
  confirmSettlement,
  createSettlement,
  getBalances,
  getHouseholds,
  getSettlements,
  rejectSettlement,
} from '../services/api'
import { useHouseholdUpdates } from '../hooks/useHouseholdUpdates'

const getCurrentUserId = () => {
  const stored =
    localStorage.getItem('user') || sessionStorage.getItem('user')

  return stored ? JSON.parse(stored).id : null
}

// The API sends whole paise; show rupees, with decimals only when needed
const formatPaise = (paise) => {
  const rupees = Math.abs(paise) / 100

  return `₹${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`
}

const formatDate = (timestamp) =>
  new Date(timestamp).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

const statusStyles = {
  confirmed: { label: '✓ Confirmed', className: 'text-emerald-600' },
  rejected: { label: 'Not received', className: 'text-red-600' },
  cancelled: { label: 'Cancelled', className: 'text-slate-400' },
}

// Fetches everything the page shows. Returns null if the user has no household.
const loadBalancesData = async () => {
  // Same rule as the Expenses and Inventory pages: use the first household
  const { households } = await getHouseholds()
  if (households.length === 0) return null

  const id = households[0]._id

  const [balanceData, settlementData] = await Promise.all([
    getBalances(id),
    getSettlements(id),
  ])

  return {
    householdId: id,
    balances: balanceData.balances,
    suggestions: balanceData.settlements,
    payments: settlementData.settlements,
  }
}

function Balances() {
  const [currentUserId] = useState(getCurrentUserId)
  const [householdId, setHouseholdId] = useState('')
  const [balances, setBalances] = useState([])
  const [suggestions, setSuggestions] = useState([])
  const [payments, setPayments] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busyId, setBusyId] = useState('')

  // Record-payment modal
  const [paying, setPaying] = useState(null)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('UPI')
  const [payNote, setPayNote] = useState('')
  const [payError, setPayError] = useState('')
  const [saving, setSaving] = useState(false)

  // Puts freshly loaded data on the page
  const applyData = useCallback((data) => {
    if (!data) return

    setHouseholdId(data.householdId)
    setBalances(data.balances)
    setSuggestions(data.suggestions)
    setPayments(data.payments)
  }, [])

  // Reloads everything. Used after every action and whenever someone in
  // the household changes something.
  const refresh = () => loadBalancesData().then(applyData)

  useEffect(() => {
    loadBalancesData()
      .then(applyData)
      .catch((err) => setLoadError(err.message))
      .finally(() => setLoading(false))
  }, [applyData])

  // Expenses, payments or members changed somewhere in the household
  useHouseholdUpdates(householdId, ['expense', 'settlement', 'household'], () => {
    refresh().catch(() => {})
  })

  const isYou = (user) => user._id === currentUserId
  const labelFor = (user) => (isYou(user) ? 'You' : user.name)

  const youAreOwed = suggestions
    .filter((settlement) => settlement.to._id === currentUserId)
    .reduce((total, settlement) => total + settlement.amountPaise, 0)

  const youOwe = suggestions
    .filter((settlement) => settlement.from._id === currentUserId)
    .reduce((total, settlement) => total + settlement.amountPaise, 0)

  const netBalance = youAreOwed - youOwe

  const pendingPayments = payments.filter(
    (payment) => payment.status === 'pending'
  )

  const pastPayments = payments.filter(
    (payment) => payment.status !== 'pending'
  )

  // ----- Record a payment -----

  const openPayModal = (suggestion) => {
    setPaying(suggestion)
    setPayAmount(String(suggestion.amountPaise / 100))
    setPayMethod('UPI')
    setPayNote('')
    setPayError('')
  }

  const closePayModal = () => {
    setPaying(null)
    setPayError('')
  }

  const handleRecordPayment = async () => {
    setPayError('')

    const amount = Number(payAmount)

    if (!payAmount || !Number.isFinite(amount) || amount <= 0) {
      setPayError('Enter an amount greater than zero.')
      return
    }

    if (Math.round(amount * 100) > paying.amountPaise) {
      setPayError(
        `You only owe ${paying.to.name} ${formatPaise(paying.amountPaise)}.`
      )
      return
    }

    setSaving(true)

    try {
      await createSettlement({
        householdId,
        to: paying.to._id,
        amount,
        method: payMethod,
        note: payNote.trim(),
      })

      await refresh()
      closePayModal()
    } catch (err) {
      setPayError(err.message)
    } finally {
      setSaving(false)
    }
  }

  // ----- Answer a pending payment -----

  const runAction = async (payment, action) => {
    setActionError('')
    setBusyId(payment._id)

    try {
      await action(payment._id)
      await refresh()
    } catch (err) {
      setActionError(err.message)
      // The payment may have changed under us, so show the current state
      refresh().catch(() => {})
    } finally {
      setBusyId('')
    }
  }

  if (loading) {
    return <p className="text-slate-500">Loading balances...</p>
  }

  if (loadError) {
    return (
      <div className="bg-red-50 border border-red-200 text-red-600 rounded-xl p-3 text-sm">
        {loadError}
      </div>
    )
  }

  if (!householdId) {
    return (
      <p className="text-slate-600">
        You are not in a household yet.{' '}
        <Link to="/household-setup" className="text-indigo-600 font-semibold">
          Create or join one
        </Link>
      </p>
    )
  }

  return (
    <div className="space-y-6">

      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-3xl font-bold text-slate-900">
          Balances & Settlements
        </h1>

        <p className="text-slate-500 mt-2">
          Keep track of who owes whom and settle up easily.
        </p>
      </div>

      {actionError && (
        <div className="bg-red-50 border border-red-200 text-red-600 rounded-xl p-3 text-sm flex items-start justify-between gap-3">
          <span>{actionError}</span>

          <button
            onClick={() => setActionError('')}
            className="font-semibold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-sm text-slate-500">
            You're owed
          </p>

          <h2 className="text-2xl font-bold text-emerald-600 mt-2">
            {formatPaise(youAreOwed)}
          </h2>

          <p className="text-xs text-slate-400 mt-2">
            Money others owe you
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-sm text-slate-500">
            You owe
          </p>

          <h2 className="text-2xl font-bold text-red-600 mt-2">
            {formatPaise(youOwe)}
          </h2>

          <p className="text-xs text-slate-400 mt-2">
            Money you owe others
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-sm text-slate-500">
            Net Balance
          </p>

          <h2
            className={`text-2xl font-bold mt-2 ${
              netBalance >= 0
                ? 'text-emerald-600'
                : 'text-red-600'
            }`}
          >
            {netBalance >= 0 ? '+' : '-'}
            {formatPaise(netBalance)}
          </h2>

          <p className="text-xs text-slate-400 mt-2">
            {netBalance > 0
              ? 'You are in credit'
              : netBalance < 0
              ? 'You owe more than you are owed'
              : 'You are all square'}
          </p>
        </div>

      </div>

      {/* Pending payments */}
      {pendingPayments.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-2xl overflow-hidden">

          <div className="p-5 border-b border-amber-100 bg-amber-50">
            <h2 className="text-lg font-bold text-slate-900">
              Pending Payments
            </h2>

            <p className="text-sm text-slate-600 mt-1">
              Balances change once the person who received the money
              confirms it.
            </p>
          </div>

          <div className="divide-y divide-slate-100">

            {pendingPayments.map((payment) => {
              const toYou = isYou(payment.to)
              const fromYou = isYou(payment.from)
              const busy = busyId === payment._id

              return (
                <div
                  key={payment._id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5"
                >

                  <div>
                    <p className="font-semibold text-slate-800">
                      {toYou
                        ? `${payment.from.name} says they paid you`
                        : fromYou
                        ? `You paid ${payment.to.name}`
                        : `${payment.from.name} paid ${payment.to.name}`}
                    </p>

                    <p className="text-sm text-slate-500 mt-1">
                      {formatPaise(payment.amountPaise)} · {payment.method} ·{' '}
                      {formatDate(payment.createdAt)}
                      {payment.note ? ` · “${payment.note}”` : ''}
                    </p>

                    {fromYou && (
                      <p className="text-xs text-amber-700 mt-1">
                        Waiting for {payment.to.name} to confirm
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">

                    {toYou && (
                      <>
                        <button
                          onClick={() => runAction(payment, confirmSettlement)}
                          disabled={busy}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-60"
                        >
                          Confirm received
                        </button>

                        <button
                          onClick={() => runAction(payment, rejectSettlement)}
                          disabled={busy}
                          className="border border-slate-300 hover:bg-slate-50 text-slate-700 px-4 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-60"
                        >
                          Not received
                        </button>
                      </>
                    )}

                    {fromYou && (
                      <button
                        onClick={() => runAction(payment, cancelSettlement)}
                        disabled={busy}
                        className="border border-slate-300 hover:bg-slate-50 text-slate-700 px-4 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-60"
                      >
                        Cancel
                      </button>
                    )}

                  </div>

                </div>
              )
            })}

          </div>

        </div>
      )}

      {/* Member balances */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">

        <div className="p-5 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">
            Member Balances
          </h2>

          <p className="text-sm text-slate-500 mt-1">
            Each member's overall position after all shared expenses and
            confirmed payments.
          </p>
        </div>

        <div className="divide-y divide-slate-100">

          {balances.map((member) => {
            const name = labelFor(member.user)

            return (
              <div
                key={member.user._id}
                className="flex items-center justify-between p-5 gap-3"
              >

                <div className="flex items-center gap-3">

                  <div className="w-11 h-11 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center font-bold">
                    {member.user.name.charAt(0).toUpperCase()}
                  </div>

                  <div>
                    <p className="font-semibold text-slate-800">
                      {name}
                      {!member.isMember && (
                        <span className="ml-2 text-xs font-medium text-slate-400">
                          Left household
                        </span>
                      )}
                    </p>

                    <p className="text-sm text-slate-500 mt-1">
                      {member.netPaise > 0
                        ? `${name} ${isYou(member.user) ? 'are' : 'is'} owed overall`
                        : member.netPaise < 0
                        ? `${name} ${isYou(member.user) ? 'owe' : 'owes'} overall`
                        : 'Settled up'}
                    </p>
                  </div>

                </div>

                <div className="text-right">
                  <p
                    className={`font-bold ${
                      member.netPaise > 0
                        ? 'text-emerald-600'
                        : member.netPaise < 0
                        ? 'text-red-600'
                        : 'text-slate-500'
                    }`}
                  >
                    {member.netPaise > 0
                      ? `+${formatPaise(member.netPaise)}`
                      : member.netPaise < 0
                      ? `-${formatPaise(member.netPaise)}`
                      : '₹0'}
                  </p>

                  <p className="text-xs text-slate-400 mt-1">
                    {member.netPaise > 0
                      ? 'Gets back'
                      : member.netPaise < 0
                      ? 'Needs to pay'
                      : 'No outstanding balance'}
                  </p>
                </div>

              </div>
            )
          })}

        </div>

      </div>

      {/* Suggested settlements */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">

        <div className="p-5 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">
            Suggested Settlements
          </h2>

          <p className="text-sm text-slate-500 mt-1">
            The fewest payments that square everyone up. Pay by UPI or
            cash, then record it here.
          </p>
        </div>

        {suggestions.length === 0 ? (
          <div className="text-center py-10">
            <div className="text-4xl mb-3">🎉</div>

            <h3 className="font-semibold text-slate-800">
              You're all settled!
            </h3>

            <p className="text-sm text-slate-500 mt-1">
              There are no pending settlements.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">

            {suggestions.map((settlement) => (
              <div
                key={`${settlement.from._id}-${settlement.to._id}`}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5"
              >

                <div className="flex items-center gap-3">

                  <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center">
                    💸
                  </div>

                  <div>
                    <p className="font-semibold text-slate-800">
                      {labelFor(settlement.from)} → {labelFor(settlement.to)}
                    </p>

                    <p className="text-sm text-slate-500 mt-1">
                      {isYou(settlement.from)
                        ? `You pay ${settlement.to.name}`
                        : isYou(settlement.to)
                        ? `${settlement.from.name} pays you`
                        : `${settlement.from.name} pays ${settlement.to.name}`}
                    </p>
                  </div>

                </div>

                <div className="flex items-center justify-between sm:justify-end gap-4">

                  <p className="text-lg font-bold text-slate-900">
                    {formatPaise(settlement.amountPaise)}
                  </p>

                  {isYou(settlement.from) && (
                    <button
                      onClick={() => openPayModal(settlement)}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
                    >
                      Record Payment
                    </button>
                  )}

                </div>

              </div>
            ))}

          </div>
        )}

      </div>

      {/* Payment history */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">

        <div className="p-5 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">
            Payment History
          </h2>

          <p className="text-sm text-slate-500 mt-1">
            Previous payments between household members.
          </p>
        </div>

        {pastPayments.length === 0 ? (
          <div className="text-center py-8 text-sm text-slate-500">
            No payments yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">

            {pastPayments.map((payment) => {
              const style = statusStyles[payment.status]

              return (
                <div
                  key={payment._id}
                  className="flex items-center justify-between gap-3 p-4"
                >

                  <div>
                    <p className="font-semibold text-slate-800">
                      {labelFor(payment.from)} → {labelFor(payment.to)}
                    </p>

                    <p className="text-sm text-slate-500 mt-1">
                      {formatDate(payment.respondedAt || payment.createdAt)}
                      {` · ${payment.method}`}
                      {payment.note ? ` · “${payment.note}”` : ''}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="font-bold text-slate-900">
                      {formatPaise(payment.amountPaise)}
                    </p>

                    <span className={`text-xs font-medium ${style.className}`}>
                      {style.label}
                    </span>
                  </div>

                </div>
              )
            })}

          </div>
        )}

      </div>

      {/* Record payment modal */}
      {paying && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">

          <div className="bg-white w-full max-w-md rounded-2xl shadow-xl">

            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-900">
                Record Payment
              </h2>

              <button
                onClick={closePayModal}
                className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 text-xl"
              >
                ×
              </button>
            </div>

            <div className="p-5 space-y-5">

              <div className="bg-indigo-50 rounded-xl p-4">
                <p className="text-sm text-slate-600">
                  You paid
                </p>

                <p className="text-lg font-bold text-indigo-700 mt-1">
                  {paying.to.name}
                </p>

                <p className="text-xs text-slate-500 mt-2">
                  You owe {paying.to.name} {formatPaise(paying.amountPaise)}.
                  You can record a smaller amount if you paid part of it.
                  {' '}{paying.to.name} will be asked to confirm.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Amount (₹)
                </label>

                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Payment method
                </label>

                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                >
                  <option value="UPI">UPI</option>
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Note (optional)
                </label>

                <input
                  type="text"
                  maxLength={200}
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="e.g. UPI ref 4821"
                  className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {payError && (
                <div className="bg-red-50 border border-red-200 text-red-600 rounded-xl p-3 text-sm">
                  {payError}
                </div>
              )}

            </div>

            <div className="p-5 border-t border-slate-200 flex gap-3">

              <button
                onClick={closePayModal}
                className="flex-1 border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold py-3 rounded-xl"
              >
                Cancel
              </button>

              <button
                onClick={handleRecordPayment}
                disabled={saving}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 rounded-xl disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Record Payment'}
              </button>

            </div>

          </div>

        </div>
      )}

    </div>
  )
}

export default Balances
