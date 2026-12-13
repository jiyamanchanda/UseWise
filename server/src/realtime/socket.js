import { Server } from 'socket.io'
import jwt from 'jsonwebtoken'
import Household from '../models/household.js'
import { CLIENT_URL } from '../config/env.js'
import { householdRoom, setIO, userRoom } from './emitter.js'

// Starts Socket.IO on the same HTTP server as the Express API.
//
// Clients connect with their login token: io(url, { auth: { token } }).
// Each socket joins one room per household the user belongs to, and a
// personal room that lets the server add it to a household's room later.
export const initSocket = (httpServer) => {
  const io = new Server(httpServer, {
    cors: { origin: CLIENT_URL },
  })

  // Reject connections without a valid token, same rule as the REST API
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token

      if (!token) {
        return next(new Error('Not authorized. Token missing.'))
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET)

      socket.data.userId = String(decoded.id)
      next()
    } catch {
      next(new Error('Invalid or expired token.'))
    }
  })

  io.on('connection', async (socket) => {
    const { userId } = socket.data

    // Join the personal room first, so a household change that happens
    // while the lookup below is still running can still reach this socket.
    socket.join(userRoom(userId))

    try {
      const households = await Household.find({ 'members.user': userId })
        .select('_id')
        .lean()

      socket.join(households.map((household) => householdRoom(household._id)))
    } catch (error) {
      console.error('Socket room setup failed:', error.message)
    }
  })

  setIO(io)

  return io
}
