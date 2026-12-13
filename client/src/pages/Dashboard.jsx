import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  getBalances,
  getExpenses,
  getHouseholds,
  getInventoryItems,
  getSettlements,
} from '../services/api'
import { useHouseholdUpdates } from '../hooks/useHouseholdUpdates'

// Must match the enum in server/src/models/expense.js
const categoryStyles = {
  Groceries: { icon: '🛒', color: 'bg-amber-100' },
  Rent: { icon: '🏠', color: 'bg-indigo-100' },
  Electricity: { icon: '⚡', color: 'bg-blue-100' },
  Water: { icon: '💧', color: 'bg-cyan-100' },
  Internet: { icon: '🌐', color: 'bg-purple-100' },
  Transportation: { icon: '🚗', color: 'bg-emerald-100' },
  Entertainment: { icon: '🎬', color: 'bg-pink-100' },
  Other: { icon: '💰', color: 'bg-slate-100' },
}

const getStoredUser = () => {
  try {
    const stored =
      localStorage.getItem('user') || sessionStorage.getItem('user')

    return stored ? JSON.parse(stored) : null
  } catch {
    return null
  }
}

// Day and hour in the user's timezone, read once when the page opens
const getNow = () => {
  const now = new Date()

  return {
    today: now.toLocaleDateString('en-CA'),
    hour: now.getHours(),
  }
}

const greetingFor = (hour) => {
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

const formatPaise = (paise) =>
  `₹${(Math.abs(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`

const formatRupees = (rupees) => formatPaise(Math.round(rupees * 100))

// "Today", "Yesterday", "3 days ago", or "20 Nov" for a YYYY-MM-DD day
const relativeDay = (day, today) => {
  const diff = Math.round(
    (new Date(`${today}T00:00:00`) - new Date(`${day}T00:00:00`)) /
      86400000
  )

  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return `${diff} days ago`

  return new Date(`${day}T00:00:00`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  })
}

// Local calendar day of a timestamp
const dayOf = (timestamp) =>
  new Date(timestamp).toLocaleDateString('en-CA')

// Fetches everything the dashboard shows. Returns null if the user has no household.
const loadDashboardData = async () => {
  // Same rule as the other pages: use the first household
  const { households } = await getHouseholds()
  if (households.length === 0) return null

  const id = households[0]._id

  const [expenseData, balanceData, inventoryData, paymentData] =
    await Promise.all([
      getExpenses(id),
      getBalances(id),
      getInventoryItems(id),
      getSettlements(id),
    ])

  return {
    householdId: id,
    expenses: expenseData.expenses,
    settlements: balanceData.settlements,
    inventory: inventoryData.inventoryItems || [],
    payments: paymentData.settlements,
  }
}

function Dashboard() {
  const [now] = useState(getNow)
  const [user] = useState(getStoredUser)
  const currentUserId = user?.id ?? null
  const firstName = user?.name?.trim().split(/\s+/)[0]

  const [expenses, setExpenses] = useState([])
  const [settlements, setSettlements] = useState([])
  const [inventory, setInventory] = useState([])
  const [payments, setPayments] = useState([])
  const [householdId, setHouseholdId] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // Puts freshly loaded data on the page
  const applyData = useCallback((data) => {
    if (!data) return

    setHouseholdId(data.householdId)
    setExpenses(data.expenses)
    setSettlements(data.settlements)
    setInventory(data.inventory)
    setPayments(data.payments)
  }, [])

  useEffect(() => {
    loadDashboardData()
      .then(applyData)
      .catch((err) => setLoadError(err.message))
      .finally(() => setLoading(false))
  }, [applyData])

  // Reload whenever someone in the household changes something. Failures
  // are ignored so a brief network blip does not wipe the page.
  useHouseholdUpdates(
    householdId,
    ['expense', 'settlement', 'inventory', 'household'],
    () => {
      loadDashboardData()
        .then(applyData)
        .catch(() => {})
    }
  )

  if (loading) {
    return <p className="text-slate-500">Loading dashboard...</p>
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

  // ----- Numbers shown on the dashboard -----

  const thisMonth = now.today.slice(0, 7)

  const monthExpenses = expenses.filter((expense) =>
    expense.date.startsWith(thisMonth)
  )

  const monthTotalPaise = monthExpenses.reduce(
    (total, expense) => total + Math.round(expense.amount * 100),
    0
  )

  const myPayments = settlements.filter(
    (settlement) => settlement.from._id === currentUserId
  )

  const paymentsToMe = settlements.filter(
    (settlement) => settlement.to._id === currentUserId
  )

  const sumPaise = (list) =>
    list.reduce((total, settlement) => total + settlement.amountPaise, 0)

  const youOwePaise = sumPaise(myPayments)
  const youAreOwedPaise = sumPaise(paymentsToMe)

  // Payments other people say they made to you, waiting for your answer
  const awaitingMe = payments.filter(
    (payment) =>
      payment.status === 'pending' && payment.to._id === currentUserId
  )

  const lowStockItems = inventory.filter(
    (item) => Number(item.quantity) <= Number(item.lowStockAt)
  )

  const stats = [
    {
      title: 'Spent This Month',
      value: formatPaise(monthTotalPaise),
      description: `${monthExpenses.length} expense${
        monthExpenses.length === 1 ? '' : 's'
      } this month`,
      icon: '💰',
      color: 'bg-indigo-100',
    },
    {
      title: 'You Owe',
      value: formatPaise(youOwePaise),
      description:
        myPayments.length === 0
          ? 'Nothing to pay'
          : `Across ${myPayments.length} member${
              myPayments.length === 1 ? '' : 's'
            }`,
      icon: '↗️',
      color: 'bg-red-100',
    },
    {
      title: "You're Owed",
      value: formatPaise(youAreOwedPaise),
      description:
        paymentsToMe.length === 0
          ? 'Nothing to collect'
          : `From ${paymentsToMe.length} member${
              paymentsToMe.length === 1 ? '' : 's'
            }`,
      icon: '↙️',
      color: 'bg-emerald-100',
    },
    {
      title: 'Low Stock Items',
      value: String(lowStockItems.length),
      description: `Out of ${inventory.length} item${
        inventory.length === 1 ? '' : 's'
      } tracked`,
      icon: '📦',
      color: 'bg-amber-100',
    },
  ]

  // Server already sorts expenses newest first
  const recentExpenses = expenses.slice(0, 4)

  // Expenses and new inventory items, newest first
  const activities = [
    ...expenses.map((expense) => ({
      key: `expense-${expense._id}`,
      at: expense.createdAt,
      icon: '💸',
      text: `${
        expense.paidBy?._id === currentUserId
          ? 'You'
          : expense.paidBy?.name || 'Someone'
      } paid for ${expense.title}`,
      detail: `${expense.category} · ${formatRupees(expense.amount)}`,
    })),
    ...inventory.map((item) => ({
      key: `inventory-${item._id}`,
      at: item.createdAt,
      icon: '📦',
      text: `${
        item.addedBy?._id === currentUserId
          ? 'You'
          : item.addedBy?.name || 'Someone'
      } added ${item.name} to inventory`,
      detail: `${item.quantity} ${item.unit}`,
    })),
  ]
    .filter((activity) => activity.at)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 4)

  const balanceRows = [...myPayments, ...paymentsToMe].slice(0, 4)

  return (
    <div className="space-y-8">

      {/* Welcome section */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">

        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900">
            {greetingFor(now.hour)}
            {firstName ? `, ${firstName}` : ''} 👋
          </h1>

          <p className="text-slate-500 mt-2">
            Here's what's happening in your household today.
          </p>
        </div>

        <Link
          to="/expenses"
          className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-3 rounded-xl font-semibold transition-colors"
        >
          <span>+</span>
          Add Expense
        </Link>

      </div>

      {/* Payments waiting for you to confirm */}
      {awaitingMe.length > 0 && (
        <Link
          to="/balances"
          className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-2xl p-4 hover:bg-amber-100 transition-colors"
        >
          <p className="text-sm font-semibold text-amber-800">
            💸 {awaitingMe.length === 1
              ? `${awaitingMe[0].from.name} says they paid you ${formatPaise(
                  awaitingMe[0].amountPaise
                )}. Confirm it.`
              : `${awaitingMe.length} payments are waiting for you to confirm.`}
          </p>

          <span className="text-sm font-semibold text-amber-700 shrink-0">
            Review →
          </span>
        </Link>
      )}

      {/* Stats cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">

        {stats.map((stat) => (
          <div
            key={stat.title}
            className="bg-white border border-slate-200 rounded-2xl p-5 hover:shadow-sm transition-shadow"
          >

            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-slate-500 font-medium">
                  {stat.title}
                </p>

                <h2 className="text-2xl font-bold text-slate-900 mt-3">
                  {stat.value}
                </h2>
              </div>

              <div className={`w-11 h-11 rounded-xl ${stat.color} flex items-center justify-center text-xl`}>
                {stat.icon}
              </div>
            </div>

            <p className="text-xs text-slate-400 mt-3">
              {stat.description}
            </p>

          </div>
        ))}

      </div>

      {/* Main content grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">

        {/* Recent expenses */}
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-2xl">

          <div className="flex items-center justify-between p-5 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Recent Expenses
              </h2>

              <p className="text-sm text-slate-500 mt-1">
                Your household's latest transactions
              </p>
            </div>

            <Link
              to="/expenses"
              className="text-sm text-indigo-600 font-semibold hover:text-indigo-700"
            >
              View all →
            </Link>
          </div>

          {recentExpenses.length === 0 ? (
            <div className="text-center py-10 px-4">
              <div className="text-4xl mb-3">🧾</div>

              <h3 className="font-semibold text-slate-800">
                No expenses yet
              </h3>

              <p className="text-sm text-slate-500 mt-1">
                Add your first shared expense to get started.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">

              {recentExpenses.map((expense) => {
                const style =
                  categoryStyles[expense.category] || categoryStyles.Other

                return (
                  <div
                    key={expense._id}
                    className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50 transition-colors"
                  >

                    <div className="flex items-center gap-3 min-w-0">

                      <div className={`w-11 h-11 rounded-xl ${style.color} flex items-center justify-center text-lg shrink-0`}>
                        {style.icon}
                      </div>

                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 truncate">
                          {expense.title}
                        </p>

                        <p className="text-xs text-slate-500 mt-1">
                          {expense.category} ·{' '}
                          {expense.paidBy?._id === currentUserId
                            ? 'You'
                            : expense.paidBy?.name || 'Unknown'}
                        </p>
                      </div>

                    </div>

                    <div className="text-right shrink-0">
                      <p className="font-semibold text-slate-900">
                        {formatRupees(expense.amount)}
                      </p>

                      <p className="text-xs text-slate-400 mt-1">
                        {relativeDay(expense.date.slice(0, 10), now.today)}
                      </p>
                    </div>

                  </div>
                )
              })}

            </div>
          )}

        </div>

        {/* Low stock */}
        <div className="bg-white border border-slate-200 rounded-2xl">

          <div className="flex items-center justify-between p-5 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Low Stock
              </h2>

              <p className="text-sm text-slate-500 mt-1">
                Items that need restocking
              </p>
            </div>

            <Link
              to="/inventory"
              className="text-sm text-indigo-600 font-semibold hover:text-indigo-700"
            >
              View all →
            </Link>
          </div>

          <div className="p-4 space-y-3">

            {lowStockItems.length === 0 ? (
              <div className="text-center py-6">
                <div className="text-3xl mb-2">✅</div>

                <p className="text-sm text-slate-500">
                  {inventory.length === 0
                    ? 'No inventory items yet.'
                    : 'Everything is well stocked.'}
                </p>
              </div>
            ) : (
              lowStockItems.slice(0, 4).map((item) => (
                <div
                  key={item._id}
                  className="p-4 bg-slate-50 rounded-xl"
                >

                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-sm text-slate-800">
                      {item.name}
                    </p>

                    <span
                      className={`text-xs px-2 py-1 rounded-full ${
                        Number(item.quantity) === 0
                          ? 'bg-red-100 text-red-600'
                          : 'bg-amber-100 text-amber-600'
                      }`}
                    >
                      {Number(item.quantity) === 0 ? 'Out' : 'Low'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between mt-3 text-xs text-slate-500">
                    <span>
                      {item.quantity} {item.unit} left
                    </span>
                    <span>📍 {item.location || 'Not specified'}</span>
                  </div>

                </div>
              ))
            )}

          </div>

        </div>

      </div>

      {/* Bottom section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

        {/* Balances */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5">

          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Your Balances
              </h2>

              <p className="text-sm text-slate-500 mt-1">
                See who owes whom
              </p>
            </div>

            <Link
              to="/balances"
              className="text-sm text-indigo-600 font-semibold hover:text-indigo-700"
            >
              View all →
            </Link>
          </div>

          <div className="space-y-4">

            {balanceRows.length === 0 ? (
              <div className="text-center py-6">
                <div className="text-3xl mb-2">🎉</div>

                <p className="text-sm text-slate-500">
                  You're all settled up.
                </p>
              </div>
            ) : (
              balanceRows.map((settlement) => {
                const youPay = settlement.from._id === currentUserId
                const other = youPay ? settlement.to : settlement.from

                return (
                  <div
                    key={`${settlement.from._id}-${settlement.to._id}`}
                    className={`flex items-center justify-between p-4 rounded-xl ${
                      youPay ? 'bg-red-50' : 'bg-emerald-50'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold ${
                          youPay
                            ? 'bg-red-100 text-red-600'
                            : 'bg-emerald-100 text-emerald-600'
                        }`}
                      >
                        {other.name.charAt(0).toUpperCase()}
                      </div>

                      <div>
                        <p className="font-semibold text-slate-800">
                          {other.name}
                        </p>

                        <p className="text-xs text-slate-500">
                          {youPay
                            ? `You owe ${other.name}`
                            : `${other.name} owes you`}
                        </p>
                      </div>
                    </div>

                    <p
                      className={`font-bold ${
                        youPay ? 'text-red-600' : 'text-emerald-600'
                      }`}
                    >
                      {formatPaise(settlement.amountPaise)}
                    </p>
                  </div>
                )
              })
            )}

          </div>

        </div>

        {/* Activity */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5">

          <div className="mb-5">
            <h2 className="text-lg font-bold text-slate-900">
              Household Activity
            </h2>

            <p className="text-sm text-slate-500 mt-1">
              Recent activity from your roommates
            </p>
          </div>

          {activities.length === 0 ? (
            <div className="text-center py-6">
              <div className="text-3xl mb-2">🕒</div>

              <p className="text-sm text-slate-500">
                No activity yet.
              </p>
            </div>
          ) : (
            <div className="space-y-5">

              {activities.map((activity) => (
                <div key={activity.key} className="flex gap-3">

                  <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center shrink-0">
                    {activity.icon}
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-800">
                      {activity.text}
                    </p>

                    <p className="text-xs text-slate-500 mt-1">
                      {activity.detail}
                    </p>
                  </div>

                  <p className="text-xs text-slate-400 shrink-0">
                    {relativeDay(dayOf(activity.at), now.today)}
                  </p>

                </div>
              ))}

            </div>
          )}

        </div>

      </div>

    </div>
  )
}

export default Dashboard
