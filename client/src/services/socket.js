import { io } from 'socket.io-client'

// The socket server runs on the same port as the REST API. VITE_API_URL
// points at ".../api", so drop that part. Set VITE_SOCKET_URL to override.
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api'
const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL || API_URL.replace(/\/api\/?$/, '')

// How long to keep the connection open after the last page stops listening,
// so moving between pages does not disconnect and reconnect every time
const CLOSE_DELAY_MS = 2000

const getToken = () =>
  localStorage.getItem('token') || sessionStorage.getItem('token')

let socket = null
let socketToken = null
let closeTimer = null
let hasConnectedBefore = false
const listeners = new Set()

const closeSocket = () => {
  if (socket) {
    socket.close()
  }

  socket = null
  socketToken = null
  hasConnectedBefore = false
}

const openSocket = (token) => {
  socket = io(SOCKET_URL, {
    // Read the token again on every (re)connect, in case it changed
    auth: (callback) => callback({ token: getToken() }),
  })
  socketToken = token
  hasConnectedBefore = false

  socket.on('household:update', (update) => {
    listeners.forEach((listener) => listener(update))
  })

  // After a dropped connection, updates may have been missed, so tell
  // listeners to reload everything. The very first connect needs no reload.
  socket.on('connect', () => {
    if (hasConnectedBefore) {
      listeners.forEach((listener) => listener({ type: 'resync' }))
    }

    hasConnectedBefore = true
  })
}

// Starts listening for household updates. Returns a function that stops.
// The connection opens with the first listener and closes shortly after
// the last one leaves. If the logged-in user changed, it reconnects with
// the new login.
export const subscribe = (listener) => {
  const token = getToken()

  if (!token) {
    return () => {}
  }

  clearTimeout(closeTimer)

  if (socket && socketToken !== token) {
    closeSocket()
  }

  if (!socket) {
    openSocket(token)
  }

  listeners.add(listener)

  return () => {
    listeners.delete(listener)

    if (listeners.size === 0) {
      closeTimer = setTimeout(closeSocket, CLOSE_DELAY_MS)
    }
  }
}
