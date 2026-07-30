const ACCOUNTS_STORAGE_KEY = 'ncm_accounts'

export interface StoredAccount {
  id: string
  name: string
  phone?: string
  email?: string
  cookie: string
  nickname?: string
  avatar?: string
  vipType: number
  uid: number
  loginTime: number
  status: 'unknown' | 'valid' | 'expired' | 'checking'
}

function generateId(): string {
  return crypto.randomUUID()
}

function loadFromStorage(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveToStorage(accounts: StoredAccount[]): void {
  localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts))
}

export async function fetchAccounts(): Promise<StoredAccount[]> {
  return loadFromStorage()
}

export async function addAccount(account: Omit<StoredAccount, 'id'>): Promise<StoredAccount> {
  const accounts = loadFromStorage()
  const dup = accounts.find(a => {
    if (account.phone && a.phone === account.phone) return true
    if (account.email && a.email === account.email) return true
    return false
  })
  if (dup) {
    dup.cookie = account.cookie
    dup.loginTime = account.loginTime
    dup.status = 'unknown'
    saveToStorage(accounts)
    return dup
  }
  const newAccount: StoredAccount = { ...account, id: generateId() }
  accounts.push(newAccount)
  saveToStorage(accounts)
  return newAccount
}

export async function getAccount(id: string): Promise<StoredAccount> {
  const accounts = loadFromStorage()
  const found = accounts.find(a => a.id === id)
  if (!found) throw new Error(`账号 ${id} 不存在`)
  return found
}

export async function getAccountCookie(id: string): Promise<string> {
  const account = await getAccount(id)
  return account.cookie
}

export async function updateAccount(id: string, updates: Partial<StoredAccount>): Promise<StoredAccount> {
  const accounts = loadFromStorage()
  const idx = accounts.findIndex(a => a.id === id)
  if (idx === -1) throw new Error(`账号 ${id} 不存在`)
  accounts[idx] = { ...accounts[idx], ...updates }
  saveToStorage(accounts)
  return accounts[idx]
}

export async function deleteAccount(id: string): Promise<void> {
  const accounts = loadFromStorage()
  const filtered = accounts.filter(a => a.id !== id)
  if (filtered.length === accounts.length) throw new Error(`账号 ${id} 不存在`)
  saveToStorage(filtered)
}
