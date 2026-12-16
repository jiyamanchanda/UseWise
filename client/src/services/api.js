
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api'

const apiRequest = async (endpoint, options = {}) => {
const token =
  localStorage.getItem('token') ||
  sessionStorage.getItem('token')
  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token && {
        Authorization: `Bearer ${token}`,
      }),
      ...options.headers,
    },
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.message || 'Something went wrong')
  }

  return data
}

export const registerUser = (userData) => {
  return apiRequest('/auth/register', {
    method: 'POST',
    body: JSON.stringify(userData),
  })
}

export const loginUser = (credentials) => {
  return apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  })
}

export const createHousehold = (name) => {
  return apiRequest('/households', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export const addHouseholdMember = (householdId, email) => {
  return apiRequest(`/households/${householdId}/members`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

export const joinHousehold = (inviteCode) => {
  return apiRequest('/households/join', {
    method: 'POST',
    body: JSON.stringify({ inviteCode }),
  })
}

// Get households belonging to the logged-in user
export const getHouseholds = () => {
  return apiRequest('/households')
}

// Get inventory items for a household
export const getInventoryItems = (householdId, filters = {}) => {
  const params = new URLSearchParams({
    householdId,
    ...filters,
  })

  return apiRequest(`/inventory?${params.toString()}`)
}

// Add a new inventory item
export const createInventoryItem = (itemData) => {
  return apiRequest('/inventory', {
    method: 'POST',
    body: JSON.stringify(itemData),
  })
}

// Update inventory item details
export const updateInventoryItem = (itemId, updatedData) => {
  return apiRequest(`/inventory/${itemId}`, {
    method: 'PATCH',
    body: JSON.stringify(updatedData),
  })
}

// Update only the item's quantity
export const updateInventoryQuantity = (itemId, quantity) => {
  return apiRequest(`/inventory/${itemId}/quantity`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity }),
  })
}

// Delete an inventory item
export const deleteInventoryItem = (itemId) => {
  return apiRequest(`/inventory/${itemId}`, {
    method: 'DELETE',
  })
}

// Get one household with member names
export const getHouseholdById = (householdId) => {
  return apiRequest(`/households/${householdId}`)
}

// Get expenses for a household
export const getExpenses = (householdId) => {
  const params = new URLSearchParams({ householdId })

  return apiRequest(`/expenses?${params.toString()}`)
}

// Add a new expense
export const createExpense = (expenseData) => {
  return apiRequest('/expenses', {
    method: 'POST',
    body: JSON.stringify(expenseData),
  })
}

// Get each member's net balance and suggested settlements (amounts in paise)
export const getBalances = (householdId) => {
  const params = new URLSearchParams({ householdId })

  return apiRequest(`/balances?${params.toString()}`)
}

// Edit an expense. Send only the fields that changed: title, amount,
// category, date, paidBy, splitAmong (list of member IDs).
export const updateExpense = (expenseId, expenseData) => {
  return apiRequest(`/expenses/${expenseId}`, {
    method: 'PATCH',
    body: JSON.stringify(expenseData),
  })
}

// Payments between household members (amounts come back in paise)
export const getSettlements = (householdId) => {
  const params = new URLSearchParams({ householdId })

  return apiRequest(`/settlements?${params.toString()}`)
}

// The payer records a payment; it stays pending until the receiver confirms
export const createSettlement = (paymentData) => {
  return apiRequest('/settlements', {
    method: 'POST',
    body: JSON.stringify(paymentData),
  })
}

// Receiver confirms the money arrived
export const confirmSettlement = (settlementId) => {
  return apiRequest(`/settlements/${settlementId}/confirm`, {
    method: 'PATCH',
  })
}

// Receiver says the money did not arrive
export const rejectSettlement = (settlementId) => {
  return apiRequest(`/settlements/${settlementId}/reject`, {
    method: 'PATCH',
  })
}

// Payer withdraws a payment that is still pending
export const cancelSettlement = (settlementId) => {
  return apiRequest(`/settlements/${settlementId}/cancel`, {
    method: 'PATCH',
  })
}

// Get chores for a household (optional filters: status, assignedTo)
export const getChores = (householdId, filters = {}) => {
  const params = new URLSearchParams({ householdId, ...filters })

  return apiRequest(`/chores?${params.toString()}`)
}

// Add a new chore
export const createChore = (choreData) => {
  return apiRequest('/chores', {
    method: 'POST',
    body: JSON.stringify(choreData),
  })
}

// Edit a chore's details (creator or admin)
export const updateChore = (choreId, choreData) => {
  return apiRequest(`/chores/${choreId}`, {
    method: 'PATCH',
    body: JSON.stringify(choreData),
  })
}

// Mark a chore 'pending' or 'completed' (assignee or admin)
export const updateChoreStatus = (choreId, status) => {
  return apiRequest(`/chores/${choreId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

// Delete a chore (creator or admin)
export const deleteChore = (choreId) => {
  return apiRequest(`/chores/${choreId}`, {
    method: 'DELETE',
  })
}
