import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  createExpense,
  getExpenses,
  getHouseholdById,
  getHouseholds,
  updateExpense,
} from '../services/api'
import { useHouseholdUpdates } from '../hooks/useHouseholdUpdates'

// Must match the enum in server/src/models/expense.js
const categoryIcons = {
  Groceries: '🛒',
  Rent: '🏠',
  Electricity: '⚡',
  Water: '💧',
  Internet: '🌐',
  Transportation: '🚗',
  Entertainment: '🎬',
  Other: '💰',
}

const categories = Object.keys(categoryIcons)

const getCurrentUserId = () => {
  const stored =
    localStorage.getItem('user') || sessionStorage.getItem('user')

  return stored ? JSON.parse(stored).id : null
}

// Today's date in the user's timezone, as YYYY-MM-DD
const today = () => new Date().toLocaleDateString('en-CA')

const formatMonth = (month) =>
  new Date(month + '-01T00:00:00').toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  })

const toViewExpense = (expense, currentUserId) => ({
  id: expense._id,
  title: expense.title,
  category: expense.category,
  paidById: expense.paidBy?._id,
  paidByName: expense.paidBy?.name || 'Unknown',
  paidBy:
    expense.paidBy?._id === currentUserId
      ? 'You'
      : expense.paidBy?.name || 'Unknown',
  date: expense.date.slice(0, 10),
  amount: expense.amount,
  icon: categoryIcons[expense.category] || '💰',
  splitBetween: expense.splitAmong,
  splitIds: expense.splitAmong.map((item) => item.user?._id),
})

// People in an expense's split who are still in the household
const shownSplitIds = (expense, members) =>
  expense.splitIds.filter((id) => members.some((member) => member.id === id))

const sameIds = (a, b) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join()

// Fetches the household, its members and its expenses. Returns null if the
// user has no household.
const loadExpensesData = async (currentUserId) => {
  // Same rule as the Inventory page: use the first household
  const { households } = await getHouseholds()
  if (households.length === 0) return null

  const id = households[0]._id
  const [{ household }, data] = await Promise.all([
    getHouseholdById(id),
    getExpenses(id),
  ])

  const members = household.members
    .filter((member) => member.user)
    .map((member) => ({
      id: member.user._id,
      name: member.user._id === currentUserId ? 'You' : member.user.name,
      role: member.role,
    }))

  return {
    householdId: id,
    members,
    isAdmin: members.some(
      (member) => member.id === currentUserId && member.role === 'admin'
    ),
    expenses: data.expenses.map((item) => toViewExpense(item, currentUserId)),
  }
}

function Expenses() {
  const [currentUserId] = useState(getCurrentUserId)
  const [expenses, setExpenses] = useState([])
  const [householdId, setHouseholdId] = useState('')
  const [members, setMembers] = useState([])
  const [isAdmin, setIsAdmin] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)

  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All Categories')
  const [monthFilter, setMonthFilter] = useState('All Time')

  // Modal state. editing is the expense being edited, or null when adding.
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState(null)

  // Form state
  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState(categories[0])
  const [paidBy, setPaidBy] = useState('')
  const [date, setDate] = useState(today)
  const [splitBetween, setSplitBetween] = useState([])
  const [error, setError] = useState('')

  // Puts freshly loaded data on the page
  const applyData = useCallback((data) => {
    if (!data) return

    setHouseholdId(data.householdId)
    setMembers(data.members)
    setIsAdmin(data.isAdmin)
    setExpenses(data.expenses)
  }, [])

  useEffect(() => {
    loadExpensesData(currentUserId)
      .then(applyData)
      .catch((err) => setLoadError(err.message))
      .finally(() => setLoading(false))
  }, [applyData, currentUserId])

  // Someone added, edited or deleted an expense, or the members changed.
  // Failures are ignored here so a brief network blip does not wipe the page.
  useHouseholdUpdates(householdId, ['expense', 'household'], () => {
    loadExpensesData(currentUserId)
      .then(applyData)
      .catch(() => {})
  })

  const months = [
    ...new Set(expenses.map((expense) => expense.date.slice(0, 7))),
  ]

  const filteredExpenses = expenses.filter((expense) => {
    const matchesSearch =
      expense.title.toLowerCase().includes(search.toLowerCase()) ||
      expense.paidBy.toLowerCase().includes(search.toLowerCase())

    const matchesCategory =
      categoryFilter === 'All Categories' ||
      expense.category === categoryFilter

    const matchesMonth =
      monthFilter === 'All Time' ||
      expense.date.startsWith(monthFilter)

    return matchesSearch && matchesCategory && matchesMonth
  })

  const totalExpenses = expenses.reduce(
    (total, expense) => total + expense.amount,
    0
  )

  const myExpenses = expenses
    .filter((expense) => expense.paidById === currentUserId)
    .reduce((total, expense) => total + expense.amount, 0)

  const transactionCount = expenses.length

  const equalShare =
    splitBetween.length > 0 && amount
      ? Number(amount) / splitBetween.length
      : 0

  // People who can be picked as payer. If the original payer has since left
  // the household they stay in the list (marked) so the form still shows it.
  const payerOptions =
    editing && !members.some((member) => member.id === editing.paidById)
      ? [
          ...members,
          { id: editing.paidById, name: `${editing.paidByName} (left)` },
        ]
      : members

  // People in the original split who have since left the household
  const leftSplitCount = editing
    ? editing.splitIds.filter(
        (id) => !members.some((member) => member.id === id)
      ).length
    : 0

  const handleMemberToggle = (member) => {
    setSplitBetween((previous) =>
      previous.includes(member)
        ? previous.filter((item) => item !== member)
        : [...previous, member]
    )
  }

  const resetForm = () => {
    setEditing(null)
    setTitle('')
    setAmount('')
    setCategory(categories[0])
    setPaidBy(currentUserId)
    setDate(today())
    setSplitBetween(members.map((member) => member.id))
    setError('')
  }

  const closeModal = () => {
    setShowModal(false)
    resetForm()
  }

  const openAddModal = () => {
    resetForm()
    setShowModal(true)
  }

  const openEditModal = (expense) => {
    setEditing(expense)
    setTitle(expense.title)
    setAmount(String(expense.amount))
    setCategory(expense.category)
    setPaidBy(expense.paidById)
    setDate(expense.date)
    // Keep only people who are still in the household
    setSplitBetween(shownSplitIds(expense, members))
    setError('')
    setShowModal(true)
  }

  const canEdit = (expense) => isAdmin || expense.paidById === currentUserId

  const handleSaveExpense = async () => {
    setError('')

    if (!title.trim()) {
      setError('Please enter an expense title.')
      return
    }

    if (!amount || Number(amount) <= 0) {
      setError('Please enter a valid amount greater than zero.')
      return
    }

    if (!date) {
      setError('Please select an expense date.')
      return
    }

    if (splitBetween.length === 0) {
      setError('Please select at least one member to split the expense.')
      return
    }

    setSaving(true)

    try {
      if (editing) {
        // Send only what changed, so an unchanged payer or split that
        // includes someone who left is not rejected
        const changes = {}

        if (title.trim() !== editing.title) changes.title = title.trim()
        if (Number(amount) !== editing.amount) changes.amount = Number(amount)
        if (category !== editing.category) changes.category = category
        if (date !== editing.date) changes.date = date
        if (paidBy !== editing.paidById) changes.paidBy = paidBy
        // Compare with the split as shown, which leaves out anyone who has
        // since left the household. If it is unchanged the split is not
        // sent, so their share stays as it was.
        if (!sameIds(splitBetween, shownSplitIds(editing, members))) {
          changes.splitAmong = splitBetween
        }

        if (Object.keys(changes).length === 0) {
          closeModal()
          return
        }

        const { expense } = await updateExpense(editing.id, changes)
        const updated = toViewExpense(expense, currentUserId)

        setExpenses((previous) =>
          previous
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((x, y) => y.date.localeCompare(x.date))
        )
      } else {
        const { expense } = await createExpense({
          householdId,
          title: title.trim(),
          amount: Number(amount),
          category,
          date,
          paidBy,
          splitAmong: splitBetween,
        })

        setExpenses((previous) =>
          [toViewExpense(expense, currentUserId), ...previous].sort((x, y) =>
            y.date.localeCompare(x.date)
          )
        )
      }

      closeModal()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <p className="text-slate-500">Loading expenses...</p>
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">

        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900">
            Expenses
          </h1>

          <p className="text-slate-500 mt-2">
            Track and manage your household expenses.
          </p>
        </div>

        <button
          onClick={openAddModal}
          className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-3 rounded-xl font-semibold transition-colors"
        >
          + Add Expense
        </button>

      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-sm text-slate-500">
            Total Household Expenses
          </p>

          <h2 className="text-2xl font-bold text-slate-900 mt-2">
            ₹{totalExpenses.toLocaleString('en-IN')}
          </h2>

          <p className="text-xs text-slate-400 mt-2">
            Across all transactions
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-sm text-slate-500">
            Paid by You
          </p>

          <h2 className="text-2xl font-bold text-indigo-600 mt-2">
            ₹{myExpenses.toLocaleString('en-IN')}
          </h2>

          <p className="text-xs text-slate-400 mt-2">
            Your contributions
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <p className="text-sm text-slate-500">
            Transactions
          </p>

          <h2 className="text-2xl font-bold text-slate-900 mt-2">
            {transactionCount}
          </h2>

          <p className="text-xs text-slate-400 mt-2">
            Recorded expenses
          </p>
        </div>

      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5">

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

          {/* Search */}
          <div>
            <label className="text-sm font-medium text-slate-700 mb-2 block">
              Search expenses
            </label>

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by expense or person..."
              className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Category */}
          <div>
            <label className="text-sm font-medium text-slate-700 mb-2 block">
              Category
            </label>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
            >
              <option>All Categories</option>

              {categories.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>

          {/* Date */}
          <div>
            <label className="text-sm font-medium text-slate-700 mb-2 block">
              Date
            </label>

            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
            >
              <option value="All Time">All Time</option>
              {months.map((month) => (
                <option key={month} value={month}>
                  {formatMonth(month)}
                </option>
              ))}
            </select>
          </div>

        </div>

      </div>

      {/* Expense list */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">

        <div className="p-5 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">
            All Transactions
          </h2>

          <p className="text-sm text-slate-500 mt-1">
            {filteredExpenses.length} transactions found
          </p>
        </div>

        {filteredExpenses.length === 0 ? (
          <div className="text-center py-12 px-4">
            <div className="text-4xl mb-3">🔍</div>

            <h3 className="font-semibold text-slate-800">
              No expenses found
            </h3>

            <p className="text-sm text-slate-500 mt-1">
              Try changing your search or filters.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">

            {filteredExpenses.map((expense) => (
              <div
                key={expense.id}
                className="flex items-center justify-between gap-4 p-4 hover:bg-slate-50 transition-colors"
              >

                <div className="flex items-center gap-3 min-w-0">

                  <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-xl shrink-0">
                    {expense.icon}
                  </div>

                  <div className="min-w-0">
                    <h3 className="font-semibold text-slate-800">
                      {expense.title}
                    </h3>

                    <p className="text-sm text-slate-500 mt-1">
                      {expense.category} · Paid by {expense.paidBy}
                    </p>

                    <p className="text-xs text-slate-400 mt-1">
                      {new Date(expense.date + 'T00:00:00').toLocaleDateString(
                        'en-IN',
                        {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        }
                      )}
                    </p>
                  </div>

                </div>

                <div className="flex items-center gap-4 shrink-0">

                  <div className="text-right">
                    <p className="font-bold text-slate-900">
                      ₹{expense.amount.toLocaleString('en-IN')}
                    </p>

                    <p className="text-xs text-slate-500 mt-1">
                      Split {expense.splitBetween?.length || 1} ways
                    </p>
                  </div>

                  {canEdit(expense) && (
                    <button
                      onClick={() => openEditModal(expense)}
                      className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 px-3 py-2 rounded-lg hover:bg-indigo-50 transition-colors"
                    >
                      Edit
                    </button>
                  )}

                </div>

              </div>
            ))}

          </div>
        )}

      </div>

      {/* Add / Edit Expense Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">

          <div className="bg-white w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl shadow-xl">

            {/* Modal header */}
            <div className="flex items-center justify-between p-5 border-b border-slate-200">
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  {editing ? 'Edit Expense' : 'Add Expense'}
                </h2>

                <p className="text-sm text-slate-500 mt-1">
                  {editing
                    ? 'Changes update everyone\'s balances.'
                    : 'Record a shared household expense.'}
                </p>
              </div>

              <button
                onClick={closeModal}
                className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500 text-xl"
              >
                ×
              </button>
            </div>

            {/* Form */}
            <div className="p-5 space-y-5">

              {/* Title */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Expense title
                </label>

                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Groceries, Electricity bill"
                  className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Amount */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Amount (₹)
                </label>

                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Category + Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Category
                  </label>

                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                  >
                    {categories.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Date
                  </label>

                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

              </div>

              {/* Paid by */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Paid by
                </label>

                <select
                  value={paidBy}
                  onChange={(e) => setPaidBy(e.target.value)}
                  className="w-full px-4 py-3 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                >
                  {payerOptions.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Split between */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-3">
                  Split expense between
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {members.map((member) => {
                    const isSelected = splitBetween.includes(member.id)

                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => handleMemberToggle(member.id)}
                        className={`p-3 rounded-xl border text-sm font-medium transition-colors ${
                          isSelected
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {isSelected ? '✓ ' : ''}
                        {member.name}
                      </button>
                    )
                  })}
                </div>

                {leftSplitCount > 0 && (
                  <p className="mt-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
                    {leftSplitCount === 1
                      ? 'Someone in the original split has left the household.'
                      : `${leftSplitCount} people in the original split have left the household.`}{' '}
                    Their share stays unless you change who splits this
                    expense; if you do, they are removed.
                  </p>
                )}

                {/* Split preview */}
                {splitBetween.length > 0 && amount && Number(amount) > 0 && (
                  <div className="mt-4 bg-slate-50 border border-slate-200 rounded-xl p-4">

                    <p className="text-sm font-semibold text-slate-700 mb-2">
                      Equal split preview
                    </p>

                    <p className="text-lg font-bold text-indigo-600">
                      ₹{equalShare.toLocaleString('en-IN', {
                        maximumFractionDigits: 2,
                      })}{' '}
                      per person
                    </p>

                    <p className="text-xs text-slate-500 mt-1">
                      ₹{Number(amount).toLocaleString('en-IN')} divided among{' '}
                      {splitBetween.length} member
                      {splitBetween.length !== 1 ? 's' : ''}
                    </p>

                  </div>
                )}
              </div>

              {/* Error */}
              {error && (
                <div className="bg-red-50 border border-red-200 text-red-600 rounded-xl p-3 text-sm">
                  {error}
                </div>
              )}

            </div>

            {/* Modal footer */}
            <div className="flex gap-3 p-5 border-t border-slate-200">

              <button
                onClick={closeModal}
                className="flex-1 border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold py-3 rounded-xl transition-colors"
              >
                Cancel
              </button>

              <button
                onClick={handleSaveExpense}
                disabled={saving}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-60"
              >
                {saving
                  ? 'Saving...'
                  : editing
                  ? 'Save Changes'
                  : 'Save Expense'}
              </button>

            </div>

          </div>

        </div>
      )}

    </div>
  )
}

export default Expenses
