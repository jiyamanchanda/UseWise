import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import jwt from 'jsonwebtoken'
import { io as connect } from 'socket.io-client'
import Household from '../models/household.js'
import { initSocket } from './socket.js'
import {
  emitHouseholdUpdate,
  getIO,
  publishHouseholdChange,
  setIO,
} from './emitter.js'
import { chain, oid } from '../testHelpers.js'

process.env.JWT_SECRET = 'test-secret'

const alice = oid()
const bob = oid()
const carol = oid()
const dave = oid() // belongs to a different household
const h1 = oid()
const h2 = oid()

// Which households each user belongs to when they connect
const memberships = {
  [alice]: [{ _id: h1 }],
  [bob]: [{ _id: h1 }],
  [carol]: [],
  [dave]: [{ _id: h2 }],
}

let httpServer
let url
const clients = []

const tokenFor = (userId) =>
  jwt.sign({ id: userId.toString() }, process.env.JWT_SECRET)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Connects a client as a user and waits until the server has put it in
// its household rooms.
const clientFor = async (userId, token = tokenFor(userId)) => {
  const socket = connect(url, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
  })
  clients.push(socket)

  await new Promise((resolve, reject) => {
    socket.on('connect', resolve)
    socket.on('connect_error', reject)
  })
  await sleep(60)

  // Count everything the client receives
  socket.received = []
  socket.on('household:update', (payload) => socket.received.push(payload))

  return socket
}

before(async () => {
  Household.find = (query) =>
    chain(memberships[query['members.user']] ?? [])

  httpServer = http.createServer()
  initSocket(httpServer)

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${httpServer.address().port}`
})

after(async () => {
  clients.forEach((socket) => socket.close())
  getIO().close()
  setIO(null)
})

test('a connection without a token is rejected', async () => {
  const socket = connect(url, {
    transports: ['websocket'],
    reconnection: false,
  })
  clients.push(socket)

  const error = await new Promise((resolve) =>
    socket.on('connect_error', resolve)
  )

  assert.equal(error.message, 'Not authorized. Token missing.')
  assert.equal(socket.connected, false)
})

test('a bad, expired or wrongly signed token is rejected', async () => {
  const expired = jwt.sign({ id: alice.toString() }, process.env.JWT_SECRET, {
    expiresIn: -10,
  })
  const wrongKey = jwt.sign({ id: alice.toString() }, 'some-other-secret')

  for (const token of ['garbage', expired, wrongKey]) {
    const socket = connect(url, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    })
    clients.push(socket)

    const error = await new Promise((resolve) =>
      socket.on('connect_error', resolve)
    )

    assert.equal(error.message, 'Invalid or expired token.')
    assert.equal(socket.connected, false)
  }
})

test('members of a household receive its updates', async () => {
  const a = await clientFor(alice)
  const b = await clientFor(bob)

  emitHouseholdUpdate(h1, { type: 'expense', action: 'created', id: 'e1' })
  await sleep(100)

  for (const socket of [a, b]) {
    assert.equal(socket.received.length, 1)
    assert.deepEqual(socket.received[0], {
      householdId: h1.toString(),
      type: 'expense',
      action: 'created',
      id: 'e1',
    })
  }
})

test('people in other households receive nothing', async () => {
  const a = await clientFor(alice)
  const d = await clientFor(dave)

  emitHouseholdUpdate(h1, { type: 'expense', action: 'updated', id: 'e2' })
  await sleep(100)

  assert.equal(a.received.length, 1)
  assert.equal(d.received.length, 0)
})

test('a user with no household receives nothing', async () => {
  const c = await clientFor(carol)

  emitHouseholdUpdate(h1, { type: 'expense', action: 'created', id: 'e3' })
  await sleep(100)

  assert.equal(c.received.length, 0)
})

test('a user with two browser tabs gets the update in both', async () => {
  const tab1 = await clientFor(alice)
  const tab2 = await clientFor(alice)

  emitHouseholdUpdate(h1, { type: 'inventory', action: 'created', id: 'i1' })
  await sleep(100)

  assert.equal(tab1.received.length, 1)
  assert.equal(tab2.received.length, 1)
})

test('someone who joins a household starts receiving its updates at once', async () => {
  const c = await clientFor(carol) // connected before joining h1
  const a = await clientFor(alice)

  const joinedHousehold = {
    _id: h1,
    members: [
      { user: alice },
      { user: bob },
      { user: carol }, // just joined
    ],
  }

  await publishHouseholdChange(joinedHousehold, {
    type: 'household',
    action: 'updated',
    id: h1.toString(),
  })
  await sleep(100)

  assert.equal(c.received.length, 1, 'new member hears about their own join')
  assert.equal(a.received.length, 1)

  // ...and keeps receiving later updates without reconnecting
  emitHouseholdUpdate(h1, { type: 'expense', action: 'created', id: 'e4' })
  await sleep(100)

  assert.equal(c.received.length, 2)
})

test('a removed member hears about it, then stops receiving updates', async () => {
  const a = await clientFor(alice)
  const b = await clientFor(bob)

  const afterRemoval = { _id: h1, members: [{ user: alice }] } // bob removed

  await publishHouseholdChange(afterRemoval, {
    type: 'household',
    action: 'updated',
    id: h1.toString(),
  })
  await sleep(100)

  assert.equal(a.received.length, 1)
  assert.equal(b.received.length, 1, 'removed member is told once')

  emitHouseholdUpdate(h1, { type: 'expense', action: 'created', id: 'e5' })
  await sleep(100)

  assert.equal(a.received.length, 2)
  assert.equal(b.received.length, 1, 'removed member gets nothing further')
})

test('emitting with no socket server running does nothing', async () => {
  const saved = getIO()
  setIO(null)

  assert.doesNotThrow(() =>
    emitHouseholdUpdate(h1, { type: 'expense', action: 'created', id: 'x' })
  )
  await assert.doesNotReject(() =>
    publishHouseholdChange({ _id: h1, members: [] }, { type: 'household' })
  )

  setIO(saved)
})

test('a failing household lookup does not break the connection', async () => {
  const original = Household.find
  Household.find = () => {
    throw new Error('db down')
  }

  const socket = await clientFor(alice)
  assert.equal(socket.connected, true)

  Household.find = original
})
