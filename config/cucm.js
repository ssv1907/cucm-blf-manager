// config/cucm.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

try {
  process.loadEnvFile()
} catch (err) {
  if (err.code !== 'ENOENT') throw err
}

/** @type {boolean} */
export const IS_PRODUCTION = process.env.NODE_ENV === 'production'

/** @type {boolean} */
export const DEBUG_SOAP = process.env.DEBUG_SOAP === 'true'

/** @type {string} */
export const CA_BUNDLE_PATH = process.env.CA_BUNDLE_PATH || '/etc/ssl/certs/ca-certificates.crt'

/** @type {string} */
export const AXL_LOGIN = process.env.AXL_LOGIN || ''

/** @type {string} */
export const AXL_PASSWORD = process.env.AXL_PASSWORD || ''

/** @type {string} */
export const SOAP_HEAD = process.env.SOAP_HEAD || ''

/** @type {string} */
export const RIS_HEAD = process.env.RIS_HEAD || ''

/**
 * Collects all environment variables matching CUCM1, CUCM2, ... in ascending numeric order
 * and parses values of format "host:LABEL" (or plain "host") into server descriptor objects.
 *
 * @returns {Array<{name: string, host: string}>} Sorted list of configured CUCM nodes.
 */
function loadCallManagersFromEnv() {
  return Object.keys(process.env)
    .filter((key) => /^CUCM\d+$/.test(key))
    .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))
    .map((key) => {
      const raw = (process.env[key] || '').trim()
      if (!raw) return null

      const separatorIdx = raw.indexOf(':')
      if (separatorIdx === -1) {
        return { name: key, host: raw }
      }

      const host = raw.slice(0, separatorIdx).trim()
      const label = raw.slice(separatorIdx + 1).trim()
      return host ? { name: label || key, host } : null
    })
    .filter(Boolean)
}

/** @type {Array<{name: string, host: string}>} */
export const CALL_MANAGERS = loadCallManagersFromEnv()

/** @type {string} */
export const DEFAULT_CUCM_HOST = (process.env.DEFAULT_CUCM_HOST || '').trim() || CALL_MANAGERS.at(0)?.host || ''

/**
 * Checks whether the provided host is present in the configured CALL_MANAGERS list.
 *
 * @param {string} host - CUCM server FQDN to validate.
 * @returns {boolean} True if the host is configured in environment variables.
 */
export function isValidCallManager(host) {
  return CALL_MANAGERS.some((mgr) => mgr.host === host)
}
