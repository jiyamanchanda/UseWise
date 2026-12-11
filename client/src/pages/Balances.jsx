import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getBalances, getHouseholds } from '../services/api'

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

function Balances() {
  const [currentUserId] = useState(getCurrentUserId)
  const [balances, setBalances] = useState([])
  const [settlements, setSettlements] = useState([])
  const [hasHousehold, setHasHousehold] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    const load = async () => {
      // Same rule as the Expenses and Inventory pages: use the first household
      const { households } = await getHouseholds()
      if (households.length === 0) return

      const data = await getBalances(households[0]._id)

      setHasHousehold(true)
      setBalances(data.balances)
      setSettlements(data.settlements)
    }

    load()
      .catch((err) => setLoadError(err.message))
      .finally(() => setLoading(false))
  }, [])

  const isYou = (user) => user._id === currentUserId
  const labelFor = (user) => (isYou(user) ? 'You' : user.name)

  const youAreOwed = settlements
    .filter((settlement) => settlement.to._id === currentUserId)
    .reduce((total, settlement) => total + settlement.amountPaise, 0)

  const youOwe = settlements
    .filter((settlement) => settlement.from._id === currentUserId)
    .reduce((total, settlement) => total + settlement.amountPaise, 0)

  const netBalance = youAreOwed - youOwe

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

  if (!hasHousehold) {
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

      {/* Member balances */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">

        <div className="p-5 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">
            Member Balances
          </h2>

          <p className="text-sm text-slate-500 mt-1">
            Each member's overall position after all shared expenses.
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
            The fewest payments that square everyone up. Pay each other
            directly by UPI or cash.
          </p>
        </div>

        {settlements.length === 0 ? (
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

            {settlements.map((settlement) => (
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

                <p className="text-lg font-bold text-slate-900">
                  {formatPaise(settlement.amountPaise)}
                </p>

              </div>
            ))}

          </div>
        )}

      </div>

    </div>
  )
}

export default Balances
