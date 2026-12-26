// Lets `node --test` load the app's TypeScript with no extra test dependency: resolves the "@/..." alias and imports
// without an extension, and strips types with the TypeScript compiler the project already has.
import { existsSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import ts from "typescript"

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const isFile = (p) => existsSync(p) && statSync(p).isFile()

export async function resolve(specifier, context, next) {
  const alias = specifier.startsWith("@/")
  const relative = specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !context.parentURL.includes("node_modules")
  if (alias || relative) {
    const base = alias ? path.join(web, specifier.slice(2)) : fileURLToPath(new URL(specifier, context.parentURL))
    const found = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(isFile)
    if (found) return { url: pathToFileURL(found).href, shortCircuit: true }
  }
  // "next/server" and friends are published for bundlers; Node needs the file name.
  if (/^next\/[a-z-]+$/.test(specifier)) return next(`${specifier}.js`, context)
  return next(specifier, context)
}

export async function load(url, context, next) {
  if (!/\.tsx?$/.test(url)) return next(url, context)
  const source = await readFile(new URL(url), "utf8")
  const { outputText } = ts.transpileModule(source, {
    fileName: fileURLToPath(url),
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, isolatedModules: true },
  })
  return { format: "module", source: outputText, shortCircuit: true }
}
