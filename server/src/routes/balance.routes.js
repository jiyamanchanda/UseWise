import express from 'express'
import { getBalances } from '../controllers/balance.controller.js'
import protect from '../middleware/auth.middleware.js'

const router = express.Router()

router.get('/', protect, getBalances)

export default router
