import mongoose from 'mongoose'
import Expense from '../models/expense.js'
import Household from '../models/household.js'
import User from '../models/user.js'
import {
  computeNetBalances,
  suggestSettlements,
} from '../utils/balances.js'

// GET /api/balances?householdId=...
// Members only. Amounts are integer paise.
export const getBalances = async (req, res) => {
  try {
    const { householdId } = req.query

    if (!householdId) {
      return res.status(400).json({
        success: false,
        message: 'Household ID is required'
      })
    }

    if (!mongoose.isValidObjectId(householdId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid household ID'
      })
    }

    const household = await Household.findById(householdId).lean()

    if (!household) {
      return res.status(404).json({
        success: false,
        message: 'Household not found'
      })
    }

    const memberIds = household.members.map(member => member.user.toString())

    if (!memberIds.includes(req.userId)) {
      return res.status(403).json({
        success: false,
        message: 'You are not a member of this household'
      })
    }

    const expenses = await Expense.find({ household: householdId })
      .select('amount paidBy splitAmong')
      .lean()

    const nets = computeNetBalances(expenses)

    // Current members always appear, even with no expenses yet
    for (const id of memberIds) {
      if (!nets.has(id)) nets.set(id, 0)
    }

    // Former members can still be owed or owe money from past expenses,
    // so they stay in the list (flagged) to keep the totals at zero.
    const users = await User.find({ _id: { $in: [...nets.keys()] } })
      .select('name email')
      .lean()

    const userById = new Map(
      users.map(user => [
        user._id.toString(),
        { _id: user._id.toString(), name: user.name, email: user.email }
      ])
    )

    const describe = (id) =>
      userById.get(id) ?? { _id: id, name: 'Unknown user', email: '' }

    const balances = [...nets.entries()]
      .map(([id, netPaise]) => ({
        user: describe(id),
        netPaise,
        isMember: memberIds.includes(id)
      }))
      // Current members first (in household order), then former members
      .sort((a, b) => {
        if (a.isMember !== b.isMember) return a.isMember ? -1 : 1
        return (
          memberIds.indexOf(a.user._id) - memberIds.indexOf(b.user._id)
        )
      })

    const settlements = suggestSettlements(nets).map(
      ({ from, to, amountPaise }) => ({
        from: describe(from),
        to: describe(to),
        amountPaise
      })
    )

    return res.status(200).json({
      success: true,
      householdId,
      balances,
      settlements
    })

  } catch (error) {
    console.error('Get balances error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Failed to calculate balances'
    })
  }
}
