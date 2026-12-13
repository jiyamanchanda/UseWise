// Balance maths for a household. Everything here works in whole paise
// (integers) so rounding never drifts. Expenses store rupees as decimals,
// so amounts are converted with Math.round(x * 100) before being summed.

export const toPaise = (rupees) => Math.round(Number(rupees) * 100)

// Net position per user in paise: (what they paid) - (their share of costs).
// Positive means the household owes them, negative means they owe the
// household. Returns a Map of userId (string) -> integer paise.
//
// Expenses must have `paidBy`, `amount` and `splitAmong: [{ user, share }]`.
// Ids may be ObjectIds or strings. Users who paid or owe on an expense are
// included even if they have since left the household, so the nets always
// add up to zero.
export const computeNetBalances = (expenses) => {
  const nets = new Map()

  const add = (id, paise) => {
    const key = String(id)
    nets.set(key, (nets.get(key) ?? 0) + paise)
  }

  for (const expense of expenses) {
    add(expense.paidBy, toPaise(expense.amount))

    for (const { user, share } of expense.splitAmong) {
      add(user, -toPaise(share))
    }
  }

  return nets
}

// Turns net positions into a short list of payments that settles everyone:
// the biggest debtor pays the biggest creditor until one of them reaches
// zero, then repeats. This needs at most (people - 1) payments. Ties are
// broken by id so the output is deterministic.
//
// Input: Map or array of [userId, netPaise]. Output:
// [{ from, to, amountPaise }] with positive integer amounts.
export const suggestSettlements = (nets) => {
  const creditors = []
  const debtors = []

  for (const [id, net] of nets) {
    if (net > 0) creditors.push({ id, amount: net })
    else if (net < 0) debtors.push({ id, amount: -net })
  }

  const largestFirst = (a, b) =>
    b.amount - a.amount || a.id.localeCompare(b.id)

  creditors.sort(largestFirst)
  debtors.sort(largestFirst)

  const settlements = []
  let d = 0
  let c = 0

  while (d < debtors.length && c < creditors.length) {
    const amount = Math.min(debtors[d].amount, creditors[c].amount)

    settlements.push({
      from: debtors[d].id,
      to: creditors[c].id,
      amountPaise: amount,
    })

    debtors[d].amount -= amount
    creditors[c].amount -= amount

    if (debtors[d].amount === 0) d += 1
    if (creditors[c].amount === 0) c += 1
  }

  return settlements
}

// Applies confirmed payments to net positions. A payment moves money from
// the payer towards the receiver: the payer's net rises (they owe less) and
// the receiver's net falls (they are owed less). Returns a new Map; the
// input is not changed. Because every payment adds and subtracts the same
// amount, the nets still sum to zero.
//
// Payments: [{ from, to, amountPaise }] with ids as strings or ObjectIds.
export const applyPayments = (nets, payments) => {
  const result = new Map(nets)

  for (const { from, to, amountPaise } of payments) {
    const fromId = String(from)
    const toId = String(to)

    result.set(fromId, (result.get(fromId) ?? 0) + amountPaise)
    result.set(toId, (result.get(toId) ?? 0) - amountPaise)
  }

  return result
}
