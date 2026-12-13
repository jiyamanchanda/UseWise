import Expense from '../models/expense.js'
import Settlement from '../models/settlement.js'
import { applyPayments, computeNetBalances } from './balances.js'

// Each person's current net position in a household, in paise:
// what they paid, minus their share of costs, adjusted by confirmed
// payments. Positive means they are owed money. Pending, rejected and
// cancelled payments do not count.
//
// Returns a Map of userId (string) -> integer paise.
export const getHouseholdNets = async (householdId) => {
  const [expenses, payments] = await Promise.all([
    Expense.find({ household: householdId })
      .select('amount paidBy splitAmong')
      .lean(),
    Settlement.find({ household: householdId, status: 'confirmed' })
      .select('from to amountPaise')
      .lean()
  ])

  return applyPayments(computeNetBalances(expenses), payments)
}
