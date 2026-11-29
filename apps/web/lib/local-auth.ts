// Local, offline login for the desktop build. Single account: username "admin", empty password.
// This is a convenience gate for a local app, not a security boundary.

export const LOCAL_USERNAME = "admin"
export const LOCAL_PASSWORD = ""
const SESSION_KEY = "caplayground.localSession"
const EVENT = "caplayground-local-auth"

export function checkCredentials(username: string, password: string): boolean {
  return username.trim().toLowerCase() === LOCAL_USERNAME && password === LOCAL_PASSWORD
}

export function isSignedIn(): boolean {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(SESSION_KEY) === LOCAL_USERNAME
  } catch {
    return false
  }
}

export function signIn(username: string, password: string): boolean {
  if (!checkCredentials(username, password)) return false
  try {
    window.localStorage.setItem(SESSION_KEY, LOCAL_USERNAME)
  } catch {
    return false
  }
  window.dispatchEvent(new Event(EVENT))
  return true
}

export function signOut(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY)
  } catch {}
  window.dispatchEvent(new Event(EVENT))
}

export function onAuthChange(cb: (signedIn: boolean) => void): () => void {
  const handler = () => cb(isSignedIn())
  window.addEventListener(EVENT, handler)
  window.addEventListener("storage", handler)
  return () => {
    window.removeEventListener(EVENT, handler)
    window.removeEventListener("storage", handler)
  }
}

// Only allow same-site relative redirects.
export function safeNext(next: string | null | undefined, fallback = "/projects"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback
  return next
}
