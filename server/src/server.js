
import http from 'http'
import app from './app.js'
import connectDB from './config/db.js'
import { PORT } from './config/env.js'
import { initSocket } from './realtime/socket.js'

const startServer = async () => {
  await connectDB()

  // Socket.IO shares the same port as the REST API
  const httpServer = http.createServer(app)
  initSocket(httpServer)

  httpServer.listen(PORT, () => {
    console.log(`UseWise server running on port ${PORT}`)
  })
}

startServer()
