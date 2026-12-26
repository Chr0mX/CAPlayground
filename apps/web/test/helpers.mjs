import { mkdtempSync, mkdirSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { after } from "node:test"

/** A throwaway data folder, set as the server's storage before any app module is imported. */
export function dataFolder() {
  const root = mkdtempSync(path.join(os.tmpdir(), "cap-test-"))
  mkdirSync(path.join(root, "projects"), { recursive: true })
  process.env.CAPLAYGROUND_DIR = root
  delete process.env.PROJECTS_DIR
  delete process.env.IMPORTS_DIR
  delete process.env.AUTH_DB_PATH
  process.env.AUTH_STORAGE = "local"
  after(() => {
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {} // Windows does not delete the account database while this process still has it open
  })
  return root
}
