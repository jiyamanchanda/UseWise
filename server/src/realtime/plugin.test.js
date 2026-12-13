import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import jwt from 'jsonwebtoken'
import { io as connect } from 'socket.io-client'
import Expense from '../models/expense.js'
import Household from '../models/household.js'
import Inventory from '../models/inventory.js'
import Settlement from '../models/settlement.js'
import { initSocket } from './socket.js'
import { setIO } from './emitter.js'
import { chain, oid } from '../testHelpers.js'

// These tests run the real models (including their schema validation and
// the realtime plugin) against a real Socket.IO server. Only the database
// write itself is replaced, because there is no MongoDB in the test run.

process.env.JWT_SECRET = 'test-secret'

const alice = oid()
const bob = oid()
const householdId = oid()

let httpServer
let io
let socket
let received

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Pretend the database accepted the write
const stubWrites = (Model) => {
  Model.collection.insertOne = async (doc) => ({
    acknowledged: true,
    insertedId: doc._id,
  })
  Model.collection.findOneAndUpdate = async () => ({ acknowledged: true })
  Model.collection.updateOne = async () => ({
    acknowledged: true,
    matchedCount: 1,
    modifiedCount: 1,
  })
}

beforeEach(async () => {
  Household.find = () => chain([{ _id: householdId }])

  httpServer = http.createServer()
  io = initSocket(httpServer)
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))

  socket = connect(`http://127.0.0.1:${httpServer.address().port}`, {
    auth: { token: jwt.sign({ id: alice.toString() }, 'test-secret') },
    transports: ['websocket'],
    reconnection: false,
  })

  received = []
  socket.on('household:update', (payload) => received.push(payload))

  await new Promise((resolve) => socket.on('connect', resolve))
  await sleep(60)

  for (const Model of [Expense, Inventory, Settlement, Household]) {
    stubWrites(Model)
  }
})

afterEach(() => {
  socket.close()
  io.close()
  setIO(null)
})

const newExpense = () =>
  new Expense({
    title: 'Groceries',
    amount: 100,
    category: 'Groceries',
    household: householdId,
    paidBy: alice,
    splitAmong: [{ user: alice, share: 100 }],
  })

test('creating an expense announces it to the household', async () => {
  const expense = newExpense()
  await expense.save()
  await sleep(100)

  assert.deepEqual(received, [
    {
      householdId: householdId.toString(),
      type: 'expense',
      action: 'created',
      id: expense._id.toString(),
    },
  ])
})

test('saving an existing expense announces an update, not a creation', async () => {
  const expense = newExpense()
  await expense.save()
  await sleep(60)
  received.length = 0

  expense.title = 'Edited'
  await expense.save()
  await sleep(100)

  assert.equal(received.length, 1)
  assert.equal(received[0].action, 'updated')
  assert.equal(received[0].type, 'expense')
})

test('deleting an expense announces it', async () => {
  const expense = newExpense()

  // What Model.findByIdAndDelete runs against the database
  Expense.collection.findOneAndDelete = async () => expense.toObject()

  await Expense.findByIdAndDelete(expense._id)
  await sleep(100)

  assert.equal(received.length, 1)
  assert.equal(received[0].action, 'deleted')
  assert.equal(received[0].id, expense._id.toString())
})

test('deleting something that does not exist announces nothing', async () => {
  Expense.collection.findOneAndDelete = async () => null

  await Expense.findByIdAndDelete(oid())
  await sleep(100)

  assert.equal(received.length, 0)
})

test('inventory and settlement saves are announced with their own type', async () => {
  await new Inventory({
    name: 'Rice',
    quantity: 2,
    unit: 'kg',
    addedBy: alice,
    household: householdId,
  }).save()

  await new Settlement({
    household: householdId,
    from: bob,
    to: alice,
    amountPaise: 500,
  }).save()

  await sleep(100)

  assert.deepEqual(
    received.map((r) => [r.type, r.action]),
    [
      ['inventory', 'created'],
      ['settlement', 'created'],
    ]
  )
})

test('household changes are announced to the household itself', async () => {
  const household = new Household({
    name: 'Flat 4',
    createdBy: alice,
    members: [{ user: alice, role: 'admin' }],
  })
  await household.save()
  await sleep(100)

  assert.equal(received.length, 1)
  assert.equal(received[0].type, 'household')
  assert.equal(received[0].householdId, household._id.toString())
})

test('an invalid document is not announced', async () => {
  const bad = new Expense({ title: 'No amount', household: householdId })

  await assert.rejects(() => bad.save())
  await sleep(100)

  assert.equal(received.length, 0)
})

test('a failing write is not announced', async () => {
  Expense.collection.insertOne = async () => {
    throw new Error('write failed')
  }

  await assert.rejects(() => newExpense().save())
  await sleep(100)

  assert.equal(received.length, 0)
})

test('saving still works when the socket server is not running', async () => {
  setIO(null)

  await assert.doesNotReject(() => newExpense().save())
})

test('a realtime failure never breaks the save', async () => {
  // Make the emit path throw
  io.to = () => {
    throw new Error('socket exploded')
  }

  await assert.doesNotReject(() => newExpense().save())
})
