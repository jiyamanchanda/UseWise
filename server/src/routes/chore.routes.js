import express from 'express'
import {
  createChore,
  deleteChore,
  getChores,
  updateChore,
  updateChoreStatus,
} from '../controllers/chore.controller.js'
import protect from '../middleware/auth.middleware.js'

const router = express.Router()

router.post('/', protect, createChore)
router.get('/', protect, getChores)
router.patch('/:id', protect, updateChore)
router.patch('/:id/status', protect, updateChoreStatus)
router.delete('/:id', protect, deleteChore)

export default router
