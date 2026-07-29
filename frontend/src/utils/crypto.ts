const KEY_NAME = 'nc_ck'
const ALGO = 'AES-GCM'
const KEY_LENGTH = 256

async function getKey(): Promise<CryptoKey> {
  let stored = sessionStorage.getItem(KEY_NAME)
  if (stored) {
    const raw = base64ToArrayBuffer(stored)
    return crypto.subtle.importKey('raw', raw, ALGO, false, ['encrypt', 'decrypt'])
  }
  const key = await crypto.subtle.generateKey({ name: ALGO, length: KEY_LENGTH }, true, ['encrypt', 'decrypt'])
  const exported = await crypto.subtle.exportKey('raw', key)
  sessionStorage.setItem(KEY_NAME, arrayBufferToBase64(exported))
  return key
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

async function encrypt(plaintext: string): Promise<string> {
  const key = await getKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encoded = new TextEncoder().encode(plaintext)
  const encrypted = await crypto.subtle.encrypt({ name: ALGO, iv }, key, encoded)
  const combined = new Uint8Array(iv.length + encrypted.byteLength)
  combined.set(iv)
  combined.set(new Uint8Array(encrypted), iv.length)
  return arrayBufferToBase64(combined.buffer)
}

async function decrypt(ciphertext: string): Promise<string> {
  try {
    const key = await getKey()
    const data = base64ToArrayBuffer(ciphertext)
    const iv = data.slice(0, 12)
    const encrypted = data.slice(12)
    const decrypted = await crypto.subtle.decrypt({ name: ALGO, iv: new Uint8Array(iv) }, key, new Uint8Array(encrypted))
    return new TextDecoder().decode(decrypted)
  } catch {
    return ciphertext
  }
}

export async function encryptAccount(account: any): Promise<any> {
  return { ...account, cookie: await encrypt(account.cookie) }
}

export async function decryptAccount(account: any): Promise<any> {
  return { ...account, cookie: await decrypt(account.cookie) }
}

export async function encryptAccounts(accounts: any[]): Promise<any[]> {
  return Promise.all(accounts.map(encryptAccount))
}

export async function decryptAccounts(accounts: any[]): Promise<any[]> {
  return Promise.all(accounts.map(decryptAccount))
}