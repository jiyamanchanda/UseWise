import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import jwt from 'jsonwebtoken'
import { io as connect } from 'socket.io-client'
import Chore from './chore.js'
import Household from './household.js'
import { initSocket } from '../realtime/socket.js'
import { setIO } from '../realtime/emitter.js'
import { chain, oid } from '../testHelpers.js'

process.env.JWT_SECRET = 'test-secret'

const alice = oid()
const householdId = oid()

const valid = () => ({
  title: 'Vacuum',
  household: householdId,
  assignedTo: alice,
  createdBy: alice,
  dueDate: new Date('2026-12-20T00:00:00.000Z'),
})

test('schema: defaults are medium priority and pending', () => {
  const chore = new Chore(valid())

  assert.equal(chore.validateSync(), undefined)
  assert.equal(chore.priority, 'Medium')
  assert.equal(chore.status, 'pending')
  assert.equal(chore.description, '')
})

test('schema: required fields and enums are enforced', () => {
  const error = new Chore({}).validateSync()

  for (const field of [
    'title',
    'household',
    'assignedTo',
    'createdBy',
    'dueDate',
  ]) {
    assert.ok(error.errors[field], `${field} should be required`)
  }

  const bad = new Chore({ ...valid(), priority: 'Urgent', status: 'done' })
  const badError = bad.validateSync()
  assert.ok(badError.errors.priority)
  assert.ok(badError.errors.status)
})

// ---------- realtime ----------

let httpServer
let io
let socket
let received

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(async () => {
  Household.find = () => chain([{ _id: householdId }])
  Chore.collection.insertOne = async (doc) => ({
    acknowledged: true,
    insertedId: doc._id,
  })
  Chore.collection.findOneAndUpdate = async () => ({ acknowledged: true })
  Chore.collection.updateOne = async () => ({
    acknowledged: true,
    matchedCount: 1,
    modifiedCount: 1,
  })

  httpServer = http.createServer()
  io = initSocket(httpServer)
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))

  received = []
  socket = connect(`http://127.0.0.1:${httpServer.address().port}`, {
    auth: { token: jwt.sign({ id: alice.toString() }, 'test-secret') },
  })
  socket.on('household:update', (update) => received.push(update))
  await new Promise((resolve) => socket.on('connect', resolve))
  await sleep(50)
})

afterEach(async () => {
  socket.close()
  io.close()
  setIO(null)
})

test('realtime: creating and changing a chore notifies the household', async () => {
  const chore = new Chore(valid())

  await chore.save()
  chore.status = 'completed'
  await chore.save()
  await sleep(100)

  assert.deepEqual(
    received.map((update) => [update.type, update.action]),
    [
      ['chore', 'created'],
      ['chore', 'updated'],
    ]
  )
  assert.equal(received[0].householdId, householdId.toString())
  assert.equal(received[0].id, chore._id.toString())
})

test('realtime: deleting a chore notifies the household', async () => {
  const chore = new Chore(valid())

  // What Model.findByIdAndDelete runs against the database
  Chore.collection.findOneAndDelete = async () => chore.toObject()

  await Chore.findByIdAndDelete(chore._id)
  await sleep(100)

  assert.deepEqual(
    received.map((update) => [update.type, update.action]),
    [['chore', 'deleted']]
  )
  assert.equal(received[0].id, chore._id.toString())
})
