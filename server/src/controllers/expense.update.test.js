import test from 'node:test'
import assert from 'node:assert/strict'
import Expense from '../models/expense.js'
import Household from '../models/household.js'
import { updateExpense } from './expense.controller.js'
import { chain, makeRes, oid } from '../testHelpers.js'

const alice = oid() // household admin
const bob = oid() // member, payer of the expense
const carol = oid() // member, not the payer
const outsider = oid()
const householdId = oid()

const household = {
  _id: householdId,
  members: [
    { user: alice, role: 'admin' },
    { user: bob, role: 'member' },
    { user: carol, role: 'member' },
  ],
}

// Bob paid 100, split three ways
const makeExpense = (overrides = {}) => ({
  _id: oid(),
  household: householdId,
  title: 'Groceries',
  category: 'Groceries',
  description: '',
  amount: 100,
  paidBy: bob,
  splitType: 'equal',
  date: new Date('2026-12-01'),
  splitAmong: [
    { user: alice, share: 33.34 },
    { user: bob, share: 33.33 },
    { user: carol, share: 33.33 },
  ],
  saved: 0,
  populated: 0,
  async save() {
    this.saved += 1
  },
  async populate() {
    this.populated += 1
    return this
  },
  ...overrides,
})

const edit = async (expense, body, userId) => {
  Household.findById = () => chain(household)
  Expense.findById = async () => expense

  const res = makeRes()
  await updateExpense(
    {
      params: { id: expense._id.toString() },
      body,
      userId: userId.toString(),
    },
    res
  )
  return res
}

const cents = (shares) =>
  shares.reduce((sum, s) => sum + Math.round(s.share * 100), 0)

test('payer can edit simple fields', async () => {
  const expense = makeExpense()

  const res = await edit(
    expense,
    {
      title: '  Weekly groceries ',
      category: 'Rent',
      description: 'Big shop',
      date: '2026-12-05',
    },
    bob
  )

  assert.equal(res.statusCode, 200)
  assert.equal(expense.title, 'Weekly groceries')
  assert.equal(expense.category, 'Rent')
  assert.equal(expense.description, 'Big shop')
  assert.equal(expense.date.toISOString().slice(0, 10), '2026-12-05')
  assert.equal(expense.saved, 1)
  assert.equal(expense.populated, 1)
})

test('admin who is not the payer can edit', async () => {
  const expense = makeExpense()
  const res = await edit(expense, { title: 'Fixed by admin' }, alice)

  assert.equal(res.statusCode, 200)
  assert.equal(expense.title, 'Fixed by admin')
})

test('a regular member who is not the payer cannot edit', async () => {
  const expense = makeExpense()
  const res = await edit(expense, { title: 'Nope' }, carol)

  assert.equal(res.statusCode, 403)
  assert.equal(expense.title, 'Groceries')
  assert.equal(expense.saved, 0)
})

test('an outsider cannot edit', async () => {
  const expense = makeExpense()
  const res = await edit(expense, { title: 'Nope' }, outsider)

  assert.equal(res.statusCode, 403)
  assert.equal(expense.saved, 0)
})

test('changing the amount recalculates the equal split in paise', async () => {
  const expense = makeExpense()
  const res = await edit(expense, { amount: 200.01 }, bob)

  assert.equal(res.statusCode, 200)
  assert.equal(expense.amount, 200.01)
  assert.equal(cents(expense.splitAmong), 20001)
  assert.equal(expense.splitAmong.length, 3)
  assert.deepEqual(
    expense.splitAmong.map((s) => s.share),
    [66.67, 66.67, 66.67]
  )
})

test('shares always add up to the new total', async () => {
  for (const amount of [0.01, 1, 99.99, 100, 1234.56, 0.1 + 0.2]) {
    const expense = makeExpense()
    await edit(expense, { amount }, bob)
    assert.equal(cents(expense.splitAmong), Math.round(amount * 100))
  }
})

test('changing who splits it recalculates between the new people', async () => {
  const expense = makeExpense()
  const res = await edit(
    expense,
    { splitAmong: [bob.toString(), carol.toString()] },
    bob
  )

  assert.equal(res.statusCode, 200)
  assert.equal(expense.splitAmong.length, 2)
  assert.deepEqual(
    expense.splitAmong.map((s) => s.share),
    [50, 50]
  )
  assert.equal(expense.amount, 100)
})

test('amount and split can change together; duplicates are removed', async () => {
  const expense = makeExpense()
  const res = await edit(
    expense,
    {
      amount: 100,
      splitAmong: [alice.toString(), bob.toString(), bob.toString()],
    },
    bob
  )

  assert.equal(res.statusCode, 200)
  assert.equal(expense.splitAmong.length, 2)
  assert.equal(cents(expense.splitAmong), 10000)
})

test('payer can be changed to another member', async () => {
  const expense = makeExpense()
  const res = await edit(expense, { paidBy: carol.toString() }, bob)

  assert.equal(res.statusCode, 200)
  assert.equal(expense.paidBy, carol.toString())
})

test('payer must be a household member', async () => {
  const expense = makeExpense()
  const res = await edit(expense, { paidBy: outsider.toString() }, bob)

  assert.equal(res.statusCode, 400)
  assert.equal(expense.saved, 0)
})

test('split must contain only household members and not be empty', async () => {
  for (const splitAmong of [
    [outsider.toString()],
    [bob.toString(), outsider.toString()],
    [],
    'bob',
    [123],
  ]) {
    const expense = makeExpense()
    const res = await edit(expense, { splitAmong }, bob)

    assert.equal(res.statusCode, 400, JSON.stringify(splitAmong))
    assert.equal(expense.saved, 0)
  }
})

test('bad amounts are refused and nothing is saved', async () => {
  for (const amount of [0, -1, 'abc', 0.004, NaN, null]) {
    const expense = makeExpense()
    const res = await edit(expense, { amount }, bob)

    assert.equal(res.statusCode, 400, `amount ${amount}`)
    assert.equal(expense.amount, 100)
    assert.equal(expense.saved, 0)
  }
})

test('bad title, category, description and date are refused', async () => {
  const bad = [
    { title: '   ' },
    { title: 42 },
    { category: 'Gambling' },
    { description: 42 },
    { date: 'not a date' },
  ]

  for (const body of bad) {
    const expense = makeExpense()
    const res = await edit(expense, body, bob)

    assert.equal(res.statusCode, 400, JSON.stringify(body))
    assert.equal(expense.saved, 0)
  }
})

test('a rejected field leaves earlier valid fields unsaved', async () => {
  const expense = makeExpense()
  const res = await edit(expense, { title: 'New title', amount: -5 }, bob)

  assert.equal(res.statusCode, 400)
  assert.equal(expense.saved, 0)
})

test('custom split expenses cannot have amount or split edited', async () => {
  const expense = makeExpense({ splitType: 'custom' })
  const res = await edit(expense, { amount: 50 }, bob)

  assert.equal(res.statusCode, 400)
  assert.equal(expense.saved, 0)
})

test('editing only the title keeps the split untouched', async () => {
  const expense = makeExpense()
  const before = JSON.stringify(expense.splitAmong)

  await edit(expense, { title: 'Renamed' }, bob)

  assert.equal(JSON.stringify(expense.splitAmong), before)
})

test('invalid ID gives 400, unknown expense 404, unknown household 404', async () => {
  const res = makeRes()
  await updateExpense(
    { params: { id: 'bad' }, body: {}, userId: bob.toString() },
    res
  )
  assert.equal(res.statusCode, 400)

  Expense.findById = async () => null
  const res2 = makeRes()
  await updateExpense(
    { params: { id: oid().toString() }, body: {}, userId: bob.toString() },
    res2
  )
  assert.equal(res2.statusCode, 404)

  Expense.findById = async () => makeExpense()
  Household.findById = () => chain(null)
  const res3 = makeRes()
  await updateExpense(
    { params: { id: oid().toString() }, body: {}, userId: bob.toString() },
    res3
  )
  assert.equal(res3.statusCode, 404)
})

test('Mongoose validation errors become 400, other failures a generic 500', async () => {
  const expense = makeExpense({
    async save() {
      const error = new Error('boom')
      error.name = 'ValidationError'
      throw error
    },
  })
  let res = await edit(expense, { title: 'x' }, bob)
  assert.equal(res.statusCode, 400)

  const broken = makeExpense({
    async save() {
      throw new Error('secret db detail')
    },
  })
  res = await edit(broken, { title: 'x' }, bob)
  assert.equal(res.statusCode, 500)
  assert.ok(!JSON.stringify(res.body).includes('secret'))
})
