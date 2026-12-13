import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import Expense from '../models/expense.js'
import Household from '../models/household.js'
import Settlement from '../models/settlement.js'
import User from '../models/user.js'
import { getBalances } from './balance.controller.js'

// These tests replace the Mongoose model lookups with in-memory data, so
// they exercise the controller's validation, authorization and response
// shape without needing a running MongoDB.

const id = () => new mongoose.Types.ObjectId()

const run = async ({ query = {}, userId }) => {
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(payload) {
      this.body = payload
      return this
    },
  }

  await getBalances({ query, userId }, res)
  return res
}

// Chainable stand-in for Mongoose queries: .select().lean() then await
const chain = (value) => {
  const q = {
    select: () => q,
    lean: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  }
  return q
}

const stub = ({ household, expenses = [], payments = [], users = [] }) => {
  Household.findById = () => chain(household)
  Expense.find = () => chain(expenses)
  Settlement.find = () => chain(payments)
  User.find = () => chain(users)
}

const alice = id()
const bob = id()
const carol = id()
const gone = id()
const householdId = id()

const baseHousehold = {
  _id: householdId,
  members: [
    { user: alice, role: 'admin' },
    { user: bob, role: 'member' },
    { user: carol, role: 'member' },
  ],
}

const users = [alice, bob, carol, gone].map((_id, i) => ({
  _id,
  name: ['Alice', 'Bob', 'Carol', 'Gone'][i],
  email: `u${i}@example.com`,
}))

test('missing household ID gives 400', async () => {
  const res = await run({ query: {}, userId: alice.toString() })
  assert.equal(res.statusCode, 400)
  assert.equal(res.body.success, false)
})

test('invalid household ID gives 400', async () => {
  const res = await run({
    query: { householdId: 'not-an-id' },
    userId: alice.toString(),
  })
  assert.equal(res.statusCode, 400)
  assert.equal(res.body.message, 'Invalid household ID')
})

test('unknown household gives 404', async () => {
  stub({ household: null })
  const res = await run({
    query: { householdId: householdId.toString() },
    userId: alice.toString(),
  })
  assert.equal(res.statusCode, 404)
})

test('non-member gets 403 and no balance data', async () => {
  stub({ household: baseHousehold })
  const res = await run({
    query: { householdId: householdId.toString() },
    userId: id().toString(),
  })
  assert.equal(res.statusCode, 403)
  assert.equal(res.body.balances, undefined)
})

test('household with no expenses lists members at zero', async () => {
  stub({ household: baseHousehold, expenses: [], users })
  const res = await run({
    query: { householdId: householdId.toString() },
    userId: alice.toString(),
  })

  assert.equal(res.statusCode, 200)
  assert.equal(res.body.balances.length, 3)
  assert.ok(res.body.balances.every((b) => b.netPaise === 0 && b.isMember))
  assert.deepEqual(res.body.settlements, [])
})

test('computes nets, includes a former member, and suggests payments', async () => {
  // Alice paid 100 split between Alice, Bob, Carol (3334 / 3333 / 3333).
  // 'gone' (no longer a member) paid 60 split between gone and Bob.
  stub({
    household: baseHousehold,
    users,
    expenses: [
      {
        amount: 100,
        paidBy: alice,
        splitAmong: [
          { user: alice, share: 33.34 },
          { user: bob, share: 33.33 },
          { user: carol, share: 33.33 },
        ],
      },
      {
        amount: 60,
        paidBy: gone,
        splitAmong: [
          { user: gone, share: 30 },
          { user: bob, share: 30 },
        ],
      },
    ],
  })

  const res = await run({
    query: { householdId: householdId.toString() },
    userId: bob.toString(),
  })

  assert.equal(res.statusCode, 200)

  const net = (name) =>
    res.body.balances.find((b) => b.user.name === name)

  assert.equal(net('Alice').netPaise, 6666)
  assert.equal(net('Bob').netPaise, -6333)
  assert.equal(net('Carol').netPaise, -3333)
  assert.equal(net('Gone').netPaise, 3000)
  assert.equal(net('Gone').isMember, false)

  // Members first, former member last
  assert.equal(res.body.balances.at(-1).user.name, 'Gone')

  const total = res.body.balances.reduce((s, b) => s + b.netPaise, 0)
  assert.equal(total, 0)

  // Settlements clear every balance
  const after = new Map(
    res.body.balances.map((b) => [b.user._id, b.netPaise])
  )
  for (const s of res.body.settlements) {
    after.set(s.from._id, after.get(s.from._id) + s.amountPaise)
    after.set(s.to._id, after.get(s.to._id) - s.amountPaise)
  }
  assert.ok([...after.values()].every((v) => v === 0))
})

test('confirmed payments reduce what people owe and are owed', async () => {
  // Alice paid 90 split between Alice, Bob, Carol: Bob and Carol owe 30 each.
  // Bob has confirmed paying Alice 30, so only Carol still owes.
  stub({
    household: baseHousehold,
    users,
    expenses: [
      {
        amount: 90,
        paidBy: alice,
        splitAmong: [
          { user: alice, share: 30 },
          { user: bob, share: 30 },
          { user: carol, share: 30 },
        ],
      },
    ],
    payments: [{ from: bob, to: alice, amountPaise: 3000 }],
  })

  const res = await run({
    query: { householdId: householdId.toString() },
    userId: alice.toString(),
  })

  const net = (name) =>
    res.body.balances.find((b) => b.user.name === name).netPaise

  assert.equal(net('Alice'), 3000)
  assert.equal(net('Bob'), 0)
  assert.equal(net('Carol'), -3000)
  assert.equal(res.body.settlements.length, 1)
  assert.equal(res.body.settlements[0].from.name, 'Carol')
  assert.equal(res.body.settlements[0].amountPaise, 3000)
})

test('a payment that clears everything leaves no suggestions', async () => {
  stub({
    household: baseHousehold,
    users,
    expenses: [
      {
        amount: 60,
        paidBy: alice,
        splitAmong: [
          { user: alice, share: 30 },
          { user: bob, share: 30 },
        ],
      },
    ],
    payments: [{ from: bob, to: alice, amountPaise: 3000 }],
  })

  const res = await run({
    query: { householdId: householdId.toString() },
    userId: bob.toString(),
  })

  assert.deepEqual(res.body.settlements, [])
  assert.ok(res.body.balances.every((b) => b.netPaise === 0))
})

test('database failure gives 500 without leaking details', async () => {
  Household.findById = () => {
    throw new Error('connection string with secrets')
  }
  const res = await run({
    query: { householdId: householdId.toString() },
    userId: alice.toString(),
  })
  assert.equal(res.statusCode, 500)
  assert.equal(res.body.message, 'Failed to calculate balances')
})
