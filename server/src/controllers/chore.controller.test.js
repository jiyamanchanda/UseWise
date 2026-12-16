import test from 'node:test'
import assert from 'node:assert/strict'
import Chore from '../models/chore.js'
import Household from '../models/household.js'
import {
  createChore,
  deleteChore,
  getChores,
  updateChore,
  updateChoreStatus,
} from './chore.controller.js'
import { chain, makeRes, oid } from '../testHelpers.js'

// The models are replaced with in-memory data, so these tests cover the
// controller's validation and permission rules without MongoDB.

const alice = oid() // admin
const bob = oid() // member
const carol = oid() // member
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

const makeChore = (overrides = {}) => ({
  _id: oid(),
  household: householdId,
  title: 'Clean kitchen',
  assignedTo: bob,
  createdBy: carol,
  dueDate: new Date('2026-12-20T00:00:00.000Z'),
  priority: 'Medium',
  status: 'pending',
  saved: 0,
  async save() {
    this.saved += 1
  },
  async populate() {
    return this
  },
  ...overrides,
})

const setup = ({ found = null, created = null, deleted = null } = {}) => {
  Household.findById = () => chain(household)
  Chore.findById = async () => found
  Chore.findByIdAndDelete = async (id) => {
    deleted?.push(String(id))
  }
  Chore.create = async (data) => {
    const doc = makeChore({ ...data, _id: oid() })
    created?.push(doc)
    return doc
  }
}

const call = async (fn, { body = {}, params = {}, query = {}, userId }) => {
  const res = makeRes()
  await fn({ body, params, query, userId: userId.toString() }, res)
  return res
}

const validBody = () => ({
  householdId: householdId.toString(),
  title: '  Take out trash ',
  dueDate: '2026-12-20',
})

// ---------- create ----------

test('create: defaults to the creator, medium priority and pending', async () => {
  const created = []
  setup({ created })

  const res = await call(createChore, { body: validBody(), userId: bob })

  assert.equal(res.statusCode, 201)
  assert.equal(created[0].title, 'Take out trash')
  assert.equal(created[0].assignedTo, bob.toString())
  assert.equal(created[0].createdBy, bob.toString())
  assert.equal(created[0].priority, 'Medium')
  assert.equal(created[0].dueDate.toISOString(), '2026-12-20T00:00:00.000Z')
})

test('create: any member can assign to another member', async () => {
  const created = []
  setup({ created })

  const body = { ...validBody(), assignedTo: carol.toString() }
  const res = await call(createChore, { body, userId: bob })

  assert.equal(res.statusCode, 201)
  assert.equal(created[0].assignedTo, carol.toString())
})

test('create: refuses an assignee outside the household', async () => {
  const created = []
  setup({ created })

  const body = { ...validBody(), assignedTo: outsider.toString() }
  const res = await call(createChore, { body, userId: bob })

  assert.equal(res.statusCode, 400)
  assert.equal(created.length, 0)
})

test('create: refuses non-members', async () => {
  setup()
  const res = await call(createChore, { body: validBody(), userId: outsider })
  assert.equal(res.statusCode, 403)
})

test('create: validates title, date and priority', async () => {
  setup()
  const bad = [
    { title: '   ' },
    { title: 5 },
    { title: 'x'.repeat(101) },
    { dueDate: undefined },
    { dueDate: '2026-02-31' },
    { dueDate: '20/12/2026' },
    { dueDate: '2026-12-20T10:00:00Z' },
    { priority: 'Urgent' },
    { description: 'x'.repeat(501) },
    { householdId: 'bad' },
  ]

  for (const change of bad) {
    const res = await call(createChore, {
      body: { ...validBody(), ...change },
      userId: bob,
    })
    assert.equal(res.statusCode, 400, JSON.stringify(change))
  }
})

// ---------- list ----------

test('list: members see chores, outsiders do not', async () => {
  let seenQuery = null
  setup()
  Chore.find = (query) => {
    seenQuery = query
    return chain([makeChore()])
  }

  const ok = await call(getChores, {
    query: { householdId: householdId.toString(), status: 'pending' },
    userId: bob,
  })
  assert.equal(ok.statusCode, 200)
  assert.equal(ok.body.count, 1)
  assert.deepEqual(seenQuery, {
    household: householdId.toString(),
    status: 'pending',
  })

  const denied = await call(getChores, {
    query: { householdId: householdId.toString() },
    userId: outsider,
  })
  assert.equal(denied.statusCode, 403)
})

test('list: rejects a bad status or ID', async () => {
  setup()
  const id = householdId.toString()

  for (const query of [
    { householdId: id, status: 'done' },
    { householdId: id, assignedTo: 'x' },
    { householdId: 'x' },
    {},
  ]) {
    const res = await call(getChores, { query, userId: bob })
    assert.equal(res.statusCode, 400, JSON.stringify(query))
  }
})

// ---------- status (assignee or admin) ----------

test('status: the assignee can complete and undo', async () => {
  const chore = makeChore()
  setup({ found: chore })
  const params = { id: chore._id.toString() }

  const done = await call(updateChoreStatus, {
    params,
    body: { status: 'completed' },
    userId: bob,
  })
  assert.equal(done.statusCode, 200)
  assert.equal(chore.status, 'completed')
  assert.equal(chore.completedBy, bob.toString())
  assert.ok(chore.completedAt instanceof Date)

  const undone = await call(updateChoreStatus, {
    params,
    body: { status: 'pending' },
    userId: bob,
  })
  assert.equal(undone.statusCode, 200)
  assert.equal(chore.status, 'pending')
  assert.equal(chore.completedAt, undefined)
  assert.equal(chore.completedBy, undefined)
})

test('status: an admin can change it for someone else', async () => {
  const chore = makeChore()
  setup({ found: chore })

  const res = await call(updateChoreStatus, {
    params: { id: chore._id.toString() },
    body: { status: 'completed' },
    userId: alice,
  })

  assert.equal(res.statusCode, 200)
  assert.equal(chore.completedBy, alice.toString())
})

test('status: another member cannot, and nothing is saved', async () => {
  const chore = makeChore()
  setup({ found: chore })

  const res = await call(updateChoreStatus, {
    params: { id: chore._id.toString() },
    body: { status: 'completed' },
    userId: carol,
  })

  assert.equal(res.statusCode, 403)
  assert.equal(chore.saved, 0)
})

test('status: rejects unknown values, bad IDs and missing chores', async () => {
  const chore = makeChore()
  setup({ found: chore })

  const badStatus = await call(updateChoreStatus, {
    params: { id: chore._id.toString() },
    body: { status: 'Completed' },
    userId: bob,
  })
  assert.equal(badStatus.statusCode, 400)

  const badId = await call(updateChoreStatus, {
    params: { id: 'x' },
    body: { status: 'completed' },
    userId: bob,
  })
  assert.equal(badId.statusCode, 400)

  setup({ found: null })
  const missing = await call(updateChoreStatus, {
    params: { id: oid().toString() },
    body: { status: 'completed' },
    userId: bob,
  })
  assert.equal(missing.statusCode, 404)
})

test('status: a non-member of the household is refused', async () => {
  const chore = makeChore()
  setup({ found: chore })

  const res = await call(updateChoreStatus, {
    params: { id: chore._id.toString() },
    body: { status: 'completed' },
    userId: outsider,
  })

  assert.equal(res.statusCode, 403)
})

// ---------- update (creator or admin) ----------

test('update: the creator can edit and reassign', async () => {
  const chore = makeChore()
  setup({ found: chore })

  const res = await call(updateChore, {
    params: { id: chore._id.toString() },
    body: {
      title: ' New title ',
      priority: 'High',
      dueDate: '2026-12-31',
      assignedTo: alice.toString(),
    },
    userId: carol,
  })

  assert.equal(res.statusCode, 200)
  assert.equal(chore.title, 'New title')
  assert.equal(chore.priority, 'High')
  assert.equal(chore.dueDate.toISOString(), '2026-12-31T00:00:00.000Z')
  assert.equal(chore.assignedTo, alice.toString())
  assert.equal(chore.saved, 1)
})

test('update: an admin can edit a chore someone else made', async () => {
  const chore = makeChore()
  setup({ found: chore })

  const res = await call(updateChore, {
    params: { id: chore._id.toString() },
    body: { title: 'Admin edit' },
    userId: alice,
  })

  assert.equal(res.statusCode, 200)
})

test('update: the assignee cannot edit it unless they created it', async () => {
  const chore = makeChore()
  setup({ found: chore })

  const res = await call(updateChore, {
    params: { id: chore._id.toString() },
    body: { title: 'Sneaky' },
    userId: bob,
  })

  assert.equal(res.statusCode, 403)
  assert.equal(chore.saved, 0)
})

test('update: refuses unknown fields, empty updates and outside assignees', async () => {
  const chore = makeChore()
  setup({ found: chore })
  const params = { id: chore._id.toString() }

  for (const body of [
    { status: 'completed' },
    { household: oid().toString() },
    {},
    { assignedTo: outsider.toString() },
    { title: '' },
    { dueDate: 'soon' },
    { priority: 'Urgent' },
  ]) {
    const res = await call(updateChore, { params, body, userId: carol })
    assert.equal(res.statusCode, 400, JSON.stringify(body))
  }

  assert.equal(chore.saved, 0)
})

test('update: keeping a former member as assignee is allowed', async () => {
  const gone = oid()
  const chore = makeChore({ assignedTo: gone })
  setup({ found: chore })

  const res = await call(updateChore, {
    params: { id: chore._id.toString() },
    body: { assignedTo: gone.toString(), title: 'Renamed' },
    userId: carol,
  })

  assert.equal(res.statusCode, 200)
})

// ---------- delete (creator or admin) ----------

test('delete: the creator and an admin can delete', async () => {
  for (const userId of [carol, alice]) {
    const chore = makeChore()
    const deleted = []
    setup({ found: chore, deleted })

    const res = await call(deleteChore, {
      params: { id: chore._id.toString() },
      userId,
    })

    assert.equal(res.statusCode, 200)
    assert.deepEqual(deleted, [chore._id.toString()])
  }
})

test('delete: the assignee or an outsider cannot', async () => {
  for (const [userId, status] of [
    [bob, 403],
    [outsider, 403],
  ]) {
    const chore = makeChore()
    const deleted = []
    setup({ found: chore, deleted })

    const res = await call(deleteChore, {
      params: { id: chore._id.toString() },
      userId,
    })

    assert.equal(res.statusCode, status)
    assert.equal(deleted.length, 0)
  }
})
