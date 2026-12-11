// utils/validators.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { DEFAULT_CUCM_HOST, isValidCallManager } from '../config/cucm.js'

/**
 * Validates a CUCM device identifier format (e.g., SEP..., CSF..., TCT..., BOT...).
 *
 * @param {string} name - Device name to validate.
 * @returns {boolean} True when the name matches safe CUCM device naming rules.
 */
export function isValidDeviceName(name) {
  return /^[a-zA-Z0-9._-]{3,50}$/.test(String(name || ''))
}

/**
 * Resolves the active CUCM Publisher FQDN from request parameters or session,
 * falling back to the default host, and persists valid selections in the session.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @returns {string} Validated CUCM Publisher FQDN.
 */
export function resolveSelectedHost(req) {
  const requestedHost = String(req.body?.host || req.query?.host || '').trim()
  if (requestedHost && isValidCallManager(requestedHost)) {
    if (req.session) {
      req.session.selectedHost = requestedHost
    }
    return requestedHost
  }

  if (req.session?.selectedHost && isValidCallManager(req.session.selectedHost)) {
    return req.session.selectedHost
  }

  return DEFAULT_CUCM_HOST
}
