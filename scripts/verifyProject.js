// scripts/verifyProject.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Eta } from 'eta'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = fs.existsSync(path.join(__dirname, 'package.json')) ? __dirname : path.resolve(__dirname, '..')
const ENTRY_FILE = path.join(ROOT_DIR, 'server.js')
const VIEWS_DIR = path.join(ROOT_DIR, 'views')
const CONTROLLERS_DIR = path.join(ROOT_DIR, 'controllers')

/**
 * Strips single-line and multi-line comments from JavaScript source code.
 *
 * @param {string} code - Raw JavaScript source text.
 * @returns {string} Source code without comments.
 */
function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/**
 * Extracts exported symbol names and relative star re-exports from JS source code.
 *
 * @param {string} rawCode - JavaScript module source text.
 * @returns {{ named: Set<string>, hasDefault: boolean, starExports: string[] }} Export descriptor.
 */
function parseExports(rawCode) {
  const code = stripComments(rawCode)
  const named = new Set()
  const starExports = []
  let hasDefault = false

  const declRegex = /\bexport\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g
  let match = null
  while ((match = declRegex.exec(code)) !== null) {
    named.add(match.at(1))
  }

  const listRegex = /\bexport\s*\{([^}]+)\}/g
  while ((match = listRegex.exec(code)) !== null) {
    const items = match.at(1).split(',')
    for (const rawItem of items) {
      const clean = rawItem.trim()
      if (!clean) continue
      const parts = clean.split(/\s+as\s+/)
      const exportedName = (parts.at(1) || parts.at(0)).trim()
      if (exportedName === 'default') {
        hasDefault = true
      } else {
        named.add(exportedName)
      }
    }
  }

  const starRegex = /\bexport\s+\*\s+from\s+['"](\.[^'"]+)['"]/g
  while ((match = starRegex.exec(code)) !== null) {
    starExports.push(match.at(1).trim())
  }

  if (/\bexport\s+default\b/.test(code)) {
    hasDefault = true
  }

  return { named, hasDefault, starExports }
}

/**
 * Extracts local relative ES imports from JS source code without spanning across multiple import statements.
 *
 * @param {string} rawCode - JavaScript module source text.
 * @returns {Array<{ specifier: string, specifiers: Array<{ imported: string, local: string }>, namespace: boolean }>} Parsed imports.
 */
function parseLocalImports(rawCode) {
  const code = stripComments(rawCode)
  const results = []
  const importRegex = /^\s*import\s+((?:\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}]*\}|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}]*\}))?))\s+from\s+['"](\.[^'"]+)['"]/gm
  let match = null

  while ((match = importRegex.exec(code)) !== null) {
    const clause = match.at(1).trim()
    const specifier = match.at(2).trim()
    const entry = { specifier, specifiers: [], namespace: false }

    if (clause.startsWith('* as ')) {
      entry.namespace = true
    } else if (clause.startsWith('{')) {
      const inner = clause.slice(1, -1)
      for (const raw of inner.split(',')) {
        const clean = raw.trim()
        if (!clean) continue
        const parts = clean.split(/\s+as\s+/)
        entry.specifiers.push({
          imported: parts.at(0).trim(),
          local: (parts.at(1) || parts.at(0)).trim(),
        })
      }
    } else {
      const parts = clause.split(',')
      const defaultPart = parts.at(0).trim()
      if (defaultPart) {
        entry.specifiers.push({ imported: 'default', local: defaultPart })
      }
      const rest = parts.slice(1).join(',').trim()
      if (rest.startsWith('{')) {
        const inner = rest.slice(1, -1)
        for (const raw of inner.split(',')) {
          const clean = raw.trim()
          if (!clean) continue
          const aliasParts = clean.split(/\s+as\s+/)
          entry.specifiers.push({
            imported: aliasParts.at(0).trim(),
            local: (aliasParts.at(1) || aliasParts.at(0)).trim(),
          })
        }
      }
    }

    results.push(entry)
  }

  return results
}

/**
 * Recursively walks all local JS imports and star re-exports starting from entryFile.
 *
 * @param {string} entryFile - Absolute path to server.js.
 * @returns {{ visited: Set<string>, errors: string[] }} Graph check report.
 */
function verifyModuleGraph(entryFile) {
  const visited = new Set()
  const rawExportCache = new Map()
  const errors = []

  function getRawExports(filePath) {
    if (rawExportCache.has(filePath)) return rawExportCache.get(filePath)
    const parsed = parseExports(fs.readFileSync(filePath, 'utf8'))
    rawExportCache.set(filePath, parsed)
    return parsed
  }

  function resolveAllExports(filePath, seen = new Set()) {
    if (seen.has(filePath) || !fs.existsSync(filePath)) {
      return { named: new Set(), hasDefault: false }
    }
    seen.add(filePath)

    const raw = getRawExports(filePath)
    const named = new Set(raw.named)

    for (const specifier of raw.starExports) {
      const targetPath = path.resolve(path.dirname(filePath), specifier)
      const nested = resolveAllExports(targetPath, seen)
      for (const symbol of nested.named) {
        named.add(symbol)
      }
    }

    return { named, hasDefault: raw.hasDefault }
  }

  function walk(currentFile) {
    if (visited.has(currentFile)) return
    visited.add(currentFile)

    if (!fs.existsSync(currentFile)) {
      errors.push(`[MISSING FILE] ${path.relative(ROOT_DIR, currentFile)}`)
      return
    }

    const code = fs.readFileSync(currentFile, 'utf8')
    const relSource = path.relative(ROOT_DIR, currentFile)

    for (const imp of parseLocalImports(code)) {
      const resolvedPath = path.resolve(path.dirname(currentFile), imp.specifier)
      const relTarget = path.relative(ROOT_DIR, resolvedPath)

      if (!fs.existsSync(resolvedPath)) {
        errors.push(`[BROKEN IMPORT] ${relSource} -> "${imp.specifier}" (${relTarget} not found)`)
        continue
      }

      const targetExports = resolveAllExports(resolvedPath)

      for (const sym of imp.specifiers) {
        if (sym.imported === 'default') {
          if (!targetExports.hasDefault) {
            errors.push(`[EXPORT MISMATCH] ${relSource} imports default from ${relTarget}, but no default export exists`)
          }
        } else if (!targetExports.named.has(sym.imported)) {
          const available = [...targetExports.named].join(', ') || 'no named exports'
          errors.push(`[EXPORT MISMATCH] ${relSource} imports "${sym.imported}" from ${relTarget}, available: [${available}]`)
        }
      }

      walk(resolvedPath)
    }

    for (const specifier of getRawExports(currentFile).starExports) {
      const resolvedPath = path.resolve(path.dirname(currentFile), specifier)
      const relTarget = path.relative(ROOT_DIR, resolvedPath)
      if (!fs.existsSync(resolvedPath)) {
        errors.push(`[BROKEN RE-EXPORT] ${relSource} -> "${specifier}" (${relTarget} not found)`)
        continue
      }
      walk(resolvedPath)
    }
  }

  walk(entryFile)
  return { visited, errors }
}
/**
 * Recursively collects files matching a predicate inside dir.
 *
 * @param {string} dir - Directory path to scan.
 * @param {(name: string) => boolean} matchName - Filename filter.
 * @returns {string[]} List of absolute file paths.
 */
function collectFiles(dir, matchName) {
  if (!fs.existsSync(dir)) return []
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files = []

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectFiles(fullPath, matchName))
    } else if (entry.isFile() && matchName(entry.name)) {
      files.push(fullPath)
    }
  }
  return files
}

/**
 * Collects context keys passed to renderWorkspace(), res.render(), or assigned to res.locals.
 *
 * @param {string} controllersDir - Path to controllers directory.
 * @returns {Set<string>} Known template context keys.
 */
function collectControllerKeys(controllersDir) {
  const keys = new Set(['title'])
  const serverCode = stripComments(fs.readFileSync(ENTRY_FILE, 'utf8'))
  const localsRegex = /\bres\.locals\.([A-Za-z_$][\w$]*)\s*=/g
  let localMatch = null
  while ((localMatch = localsRegex.exec(serverCode)) !== null) {
    keys.add(localMatch.at(1))
  }

  const controllerFiles = collectFiles(controllersDir, (name) => name.endsWith('.js'))
  for (const filePath of controllerFiles) {
    const ctrlCode = stripComments(fs.readFileSync(filePath, 'utf8'))
    const renderCallRegex = /(?:renderWorkspace|res\.render)\s*\([^,]+,\s*\{([\s\S]*?)\}\s*\)/g
    let callMatch = null
    while ((callMatch = renderCallRegex.exec(ctrlCode)) !== null) {
      const objBody = callMatch.at(1)
      const propRegex = /\b([A-Za-z_$][\w$]*)\s*(?::|,|\n|\r|\})/g
      let propMatch = null
      while ((propMatch = propRegex.exec(objBody)) !== null) {
        keys.add(propMatch.at(1))
      }
    }
  }

  return keys
}

/**
 * Extracts object literal keys or `it` passthrough from an include() call's second argument.
 *
 * @param {string} secondArg - Raw second argument string inside include(path, secondArg).
 * @param {Set<string>} parentKeys - Context keys available in the calling template.
 * @returns {Set<string>} Resolved keys passed into the included template.
 */
function parseIncludeProps(secondArg, parentKeys) {
  const trimmed = String(secondArg || '').trim()
  if (!trimmed) return new Set()
  if (trimmed === 'it') return new Set(parentKeys)

  const resolved = new Set()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const body = trimmed.slice(1, -1)
    if (/\.\.\.\s*it\b/.test(body)) {
      for (const k of parentKeys) resolved.add(k)
    }
    const propRegex = /\b([A-Za-z_$][\w$]*)\s*(?::|,|$)/g
    let match = null
    while ((match = propRegex.exec(body)) !== null) {
      resolved.add(match.at(1))
    }
  }
  return resolved
}

/**
 * Verifies Eta template compilation, include paths, and strict it.* context propagation.
 *
 * @returns {{ checkedTemplates: number, errors: string[] }} Eta audit report.
 */
function verifyEtaTemplates() {
  const errors = []
  const templates = collectFiles(VIEWS_DIR, (name) => name.endsWith('.html'))

  const eta = new Eta({
    views: VIEWS_DIR,
    defaultExtension: '.html',
    cache: false,
  })

  const controllerKeys = collectControllerKeys(CONTROLLERS_DIR)
  const templateCalls = new Map()
  const includedTargets = new Set()

  for (const tplPath of templates) {
    const relTpl = path.relative(ROOT_DIR, tplPath)
    const content = fs.readFileSync(tplPath, 'utf8')

    try {
      eta.compile(content)
    } catch (err) {
      errors.push(`[ETA SYNTAX ERROR] ${relTpl}: ${err.message}`)
    }

    const calls = []
    const includeRegex = /include\(\s*['"]([^'"]+)['"]\s*(?:,\s*(\{[\s\S]*?\}|it))?\s*\)/g
    let incMatch = null
    while ((incMatch = includeRegex.exec(content)) !== null) {
      const incTarget = incMatch.at(1)
      const secondArg = incMatch.at(2) || ''
      const withExt = incTarget.endsWith('.html') ? incTarget : `${incTarget}.html`
      const resolvedInc = path.resolve(path.dirname(tplPath), withExt)

      if (!fs.existsSync(resolvedInc)) {
        errors.push(`[ETA BROKEN INCLUDE] ${relTpl} includes "${incTarget}", but file was not found`)
      } else {
        includedTargets.add(resolvedInc)
        calls.push({ target: resolvedInc, secondArg })
      }
    }
    templateCalls.set(tplPath, calls)
  }

  // Propagate context keys from top-level rendered views down through include() calls
  const availableKeysByTemplate = new Map()
  for (const tplPath of templates) {
    availableKeysByTemplate.set(tplPath, includedTargets.has(tplPath) ? new Set() : new Set(controllerKeys))
  }

  let changed = true
  while (changed) {
    changed = false
    for (const [callerPath, calls] of templateCalls.entries()) {
      const callerKeys = availableKeysByTemplate.get(callerPath)
      for (const call of calls) {
        const passedKeys = parseIncludeProps(call.secondArg, callerKeys)
        const targetKeys = availableKeysByTemplate.get(call.target)
        for (const key of passedKeys) {
          if (!targetKeys.has(key)) {
            targetKeys.add(key)
            changed = true
          }
        }
      }
    }
  }

  for (const tplPath of templates) {
    const relTpl = path.relative(ROOT_DIR, tplPath)
    const content = fs.readFileSync(tplPath, 'utf8')
    const allowedKeys = availableKeysByTemplate.get(tplPath)

    const itPropRegex = /\bit\.([A-Za-z_$][\w$]*)/g
    let propMatch = null
    const seenProps = new Set()
    while ((propMatch = itPropRegex.exec(content)) !== null) {
      const prop = propMatch.at(1)
      if (seenProps.has(prop)) continue
      seenProps.add(prop)

      if (!allowedKeys.has(prop)) {
        errors.push(`[ETA CONTEXT ERROR] ${relTpl} accesses "it.${prop}", which is not passed by controllers or parent include()`)
      }
    }
  }

  return { checkedTemplates: templates.length, errors }
}

console.log('=== 1. Module import/export graph from server.js ===')
const graphReport = verifyModuleGraph(ENTRY_FILE)
console.log(`Checked modules: ${graphReport.visited.size}`)
for (const file of graphReport.visited) {
  console.log(`  ✔ ${path.relative(ROOT_DIR, file)}`)
}

console.log('\n=== 2. Eta templates and it.* context ===')
const etaReport = verifyEtaTemplates()
console.log(`Checked templates: ${etaReport.checkedTemplates}`)

const allErrors = [...graphReport.errors, ...etaReport.errors]

if (allErrors.length > 0) {
  console.error('\nERRORS FOUND:')
  for (const err of allErrors) {
    console.error(`  ✖ ${err}`)
  }
  process.exit(1)
} else {
  console.log('\nAll imports, exports, and Eta templates are consistent.')
}
