import test from 'node:test'
import assert from 'node:assert/strict'
import Expense from '../models/expense.js'
import Settlement from '../models/settlement.js'
import { getHouseholdNets } from './householdNets.js'
import { chain, oid } from '../testHelpers.js'

const alice = oid()
const bob = oid()
const householdId = oid()

// Bob owes Alice 50
const expenses = [
  {
    amount: 100,
    paidBy: alice,
    splitAmong: [
      { user: alice, share: 50 },
      { user: bob, share: 50 },
    ],
  },
]

// A fake payments collection that really filters by the query it is given,
// so a wrong status filter changes the answer.
const payments = [
  { status: 'pending', from: bob, to: alice, amountPaise: 1000 },
  { status: 'rejected', from: bob, to: alice, amountPaise: 2000 },
  { status: 'cancelled', from: bob, to: alice, amountPaise: 3000 },
  { status: 'confirmed', from: bob, to: alice, amountPaise: 500 },
]

const setup = () => {
  const queries = []

  Expense.find = (query) => {
    queries.push({ model: 'expense', query })
    return chain(expenses)
  }

  Settlement.find = (query) => {
    queries.push({ model: 'settlement', query })
    return chain(payments.filter((p) => p.status === query.status))
  }

  return queries
}

test('only confirmed payments change the balance', async () => {
  setup()

  const nets = await getHouseholdNets(householdId)

  // Bob owed 5000; the confirmed 500 leaves 4500. Pending, rejected and
  // cancelled payments must not count.
  assert.equal(nets.get(bob.toString()), -4500)
  assert.equal(nets.get(alice.toString()), 4500)
})

test('queries are limited to the requested household', async () => {
  const queries = setup()

  await getHouseholdNets(householdId)

  assert.equal(queries.length, 2)
  for (const { query } of queries) {
    assert.equal(query.household, householdId)
  }
})

test('no expenses and no payments gives an empty map', async () => {
  Expense.find = () => chain([])
  Settlement.find = () => chain([])

  const nets = await getHouseholdNets(householdId)

  assert.equal(nets.size, 0)
})
