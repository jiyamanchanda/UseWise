import express from 'express'
import {
  cancelSettlement,
  confirmSettlement,
  createSettlement,
  getSettlements,
  rejectSettlement,
} from '../controllers/settlement.controller.js'
import protect from '../middleware/auth.middleware.js'

const router = express.Router()

router.post('/', protect, createSettlement)
router.get('/', protect, getSettlements)
router.patch('/:id/confirm', protect, confirmSettlement)
router.patch('/:id/reject', protect, rejectSettlement)
router.patch('/:id/cancel', protect, cancelSettlement)

export default router
