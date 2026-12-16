import mongoose from 'mongoose'
import Chore, { CHORE_PRIORITIES, CHORE_STATUSES } from '../models/chore.js'
import Household from '../models/household.js'

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

// Accepts "YYYY-MM-DD" only and returns midnight UTC, or null if invalid
const parseDay = (value) => {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return null

  const date = new Date(`${value}T00:00:00.000Z`)

  // Rejects things like 2026-02-31, which JavaScript would roll over
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return null
  }

  return date
}

const fail = (res, status, message) =>
  res.status(status).json({ success: false, message })

// Loads a household and the caller's membership in it.
// Returns { household, member } or { status, message }.
const loadAsMember = async (householdId, userId) => {
  const household = await Household.findById(householdId)

  if (!household) {
    return { status: 404, message: 'Household not found' }
  }

  const member = household.members.find(
    (item) => item.user.toString() === userId
  )

  if (!member) {
    return { status: 403, message: 'You are not a member of this household' }
  }

  return { household, member }
}

const isMemberOf = (household, userId) =>
  household.members.some((item) => item.user.toString() === String(userId))

const populateChore = (chore) =>
  chore.populate([
    { path: 'assignedTo', select: 'name email' },
    { path: 'createdBy', select: 'name email' },
    { path: 'completedBy', select: 'name email' }
  ])

// Shared by update / status / delete: validates the ID, finds the chore and
// checks the caller belongs to its household.
const loadChore = async (req, res) => {
  const { id } = req.params

  if (!mongoose.isValidObjectId(id)) {
    fail(res, 400, 'Invalid chore ID')
    return null
  }

  const chore = await Chore.findById(id)

  if (!chore) {
    fail(res, 404, 'Chore not found')
    return null
  }

  const access = await loadAsMember(chore.household, req.userId)

  if (access.status) {
    fail(res, access.status, access.message)
    return null
  }

  return { chore, ...access }
}

// Returns an error message, or null when the field is acceptable
const checkTitle = (title) =>
  typeof title !== 'string' || !title.trim()
    ? 'Chore title is required'
    : title.trim().length > 100
    ? 'Title must be 100 characters or fewer'
    : null

const checkDescription = (description) =>
  typeof description !== 'string'
    ? 'Description must be text'
    : description.trim().length > 500
    ? 'Description must be 500 characters or fewer'
    : null

// POST /api/chores
export const createChore = async (req, res) => {
  try {
    const {
      householdId,
      title,
      description = '',
      assignedTo,
      dueDate,
      priority = 'Medium'
    } = req.body

    if (!householdId || !mongoose.isValidObjectId(householdId)) {
      return fail(res, 400, 'A valid household ID is required')
    }

    const titleError = checkTitle(title)
    if (titleError) return fail(res, 400, titleError)

    const descriptionError = checkDescription(description)
    if (descriptionError) return fail(res, 400, descriptionError)

    const due = parseDay(dueDate)
    if (!due) return fail(res, 400, 'Due date must be a valid YYYY-MM-DD date')

    if (!CHORE_PRIORITIES.includes(priority)) {
      return fail(res, 400, 'Invalid priority')
    }

    const access = await loadAsMember(householdId, req.userId)
    if (access.status) return fail(res, access.status, access.message)

    // Defaults to the person creating it
    const assigneeId = assignedTo ?? req.userId

    if (
      typeof assigneeId !== 'string' ||
      !isMemberOf(access.household, assigneeId)
    ) {
      return fail(res, 400, 'Chores can only be assigned to household members')
    }

    const chore = await Chore.create({
      title: title.trim(),
      description: description.trim(),
      household: householdId,
      assignedTo: assigneeId,
      createdBy: req.userId,
      dueDate: due,
      priority
    })

    await populateChore(chore)

    return res.status(201).json({
      success: true,
      message: 'Chore created successfully',
      chore
    })
  } catch (error) {
    console.error('Create chore error:', error.message)
    return fail(res, 500, 'Failed to create chore')
  }
}

// GET /api/chores?householdId=...&status=pending|completed&assignedTo=...
export const getChores = async (req, res) => {
  try {
    const { householdId, status, assignedTo } = req.query

    if (
      typeof householdId !== 'string' ||
      !mongoose.isValidObjectId(householdId)
    ) {
      return fail(res, 400, 'A valid household ID is required')
    }

    if (status !== undefined && !CHORE_STATUSES.includes(status)) {
      return fail(res, 400, 'Invalid status')
    }

    if (
      assignedTo !== undefined &&
      (typeof assignedTo !== 'string' || !mongoose.isValidObjectId(assignedTo))
    ) {
      return fail(res, 400, 'Invalid assignee ID')
    }

    const access = await loadAsMember(householdId, req.userId)
    if (access.status) return fail(res, access.status, access.message)

    const query = { household: householdId }
    if (status) query.status = status
    if (assignedTo) query.assignedTo = assignedTo

    const chores = await Chore.find(query)
      .populate('assignedTo', 'name email')
      .populate('createdBy', 'name email')
      .populate('completedBy', 'name email')
      .sort({ dueDate: 1, createdAt: -1 })

    return res.status(200).json({
      success: true,
      count: chores.length,
      chores
    })
  } catch (error) {
    console.error('Get chores error:', error.message)
    return fail(res, 500, 'Failed to fetch chores')
  }
}

// PATCH /api/chores/:id  (creator or admin)
export const updateChore = async (req, res) => {
  try {
    const loaded = await loadChore(req, res)
    if (!loaded) return

    const { chore, household, member } = loaded

    const canEdit =
      chore.createdBy.toString() === req.userId || member.role === 'admin'

    if (!canEdit) {
      return fail(
        res,
        403,
        'Only the person who created the chore or an admin can change it'
      )
    }

    const allowed = ['title', 'description', 'assignedTo', 'dueDate', 'priority']
    const unknown = Object.keys(req.body).filter((key) => !allowed.includes(key))

    if (unknown.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid fields in update request',
        invalidFields: unknown
      })
    }

    if (Object.keys(req.body).length === 0) {
      return fail(res, 400, 'Please provide at least one field to update')
    }

    const { title, description, assignedTo, dueDate, priority } = req.body

    if (title !== undefined) {
      const error = checkTitle(title)
      if (error) return fail(res, 400, error)
      chore.title = title.trim()
    }

    if (description !== undefined) {
      const error = checkDescription(description)
      if (error) return fail(res, 400, error)
      chore.description = description.trim()
    }

    if (dueDate !== undefined) {
      const due = parseDay(dueDate)
      if (!due) return fail(res, 400, 'Due date must be a valid YYYY-MM-DD date')
      chore.dueDate = due
    }

    if (priority !== undefined) {
      if (!CHORE_PRIORITIES.includes(priority)) {
        return fail(res, 400, 'Invalid priority')
      }
      chore.priority = priority
    }

    // Reassigning needs a current member. Keeping the same person is always
    // fine, even if they have since left the household.
    if (assignedTo !== undefined) {
      if (typeof assignedTo !== 'string') {
        return fail(res, 400, 'Chores can only be assigned to household members')
      }

      if (
        assignedTo !== chore.assignedTo.toString() &&
        !isMemberOf(household, assignedTo)
      ) {
        return fail(res, 400, 'Chores can only be assigned to household members')
      }

      chore.assignedTo = assignedTo
    }

    await chore.save()
    await populateChore(chore)

    return res.status(200).json({
      success: true,
      message: 'Chore updated successfully',
      chore
    })
  } catch (error) {
    console.error('Update chore error:', error.message)
    return fail(res, 500, 'Failed to update chore')
  }
}

// PATCH /api/chores/:id/status  { status: 'pending' | 'completed' }
// (assignee or admin)
export const updateChoreStatus = async (req, res) => {
  try {
    const loaded = await loadChore(req, res)
    if (!loaded) return

    const { chore, member } = loaded
    const { status } = req.body

    if (!CHORE_STATUSES.includes(status)) {
      return fail(res, 400, 'Status must be pending or completed')
    }

    const isAssignee = chore.assignedTo.toString() === req.userId

    if (!isAssignee && member.role !== 'admin') {
      return fail(
        res,
        403,
        'Only the person assigned to the chore or an admin can change its status'
      )
    }

    if (status === 'completed') {
      chore.status = 'completed'
      chore.completedAt = new Date()
      chore.completedBy = req.userId
    } else {
      chore.status = 'pending'
      chore.completedAt = undefined
      chore.completedBy = undefined
    }

    await chore.save()
    await populateChore(chore)

    return res.status(200).json({
      success: true,
      message: 'Chore status updated successfully',
      chore
    })
  } catch (error) {
    console.error('Update chore status error:', error.message)
    return fail(res, 500, 'Failed to update chore status')
  }
}

// DELETE /api/chores/:id  (creator or admin)
export const deleteChore = async (req, res) => {
  try {
    const loaded = await loadChore(req, res)
    if (!loaded) return

    const { chore, member } = loaded

    const canDelete =
      chore.createdBy.toString() === req.userId || member.role === 'admin'

    if (!canDelete) {
      return fail(
        res,
        403,
        'Only the person who created the chore or an admin can delete it'
      )
    }

    await Chore.findByIdAndDelete(chore._id)

    return res.status(200).json({
      success: true,
      message: 'Chore deleted successfully'
    })
  } catch (error) {
    console.error('Delete chore error:', error.message)
    return fail(res, 500, 'Failed to delete chore')
  }
}
