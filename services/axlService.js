// services/axlService.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { axlRequest, risRequest } from './cucmClient.js'
import * as xml from './soapTemplates.js'
import { logger } from './logger.js'

/**
 * Sanitizes user input for safe interpolation into CUCM Informix SQL string literals.
 * Allows digits, letters, +, *, #, -, _, ., @, and spaces; escapes single quotes.
 *
 * @param {unknown} raw - Raw input string.
 * @returns {string} SQL-safe string literal content.
 */
function sanitizeSqlLiteral(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9+*#_.@\-\s]/g, '')
    .replaceAll("'", "''")
}

/**
 * Normalizes executeSQLQuery XML response into an array of row objects.
 *
 * @param {Object} sqlResponse - Parsed SOAP response from executeSQLQuery.
 * @returns {Array<Object>} List of row objects.
 */
function extractSqlRows(sqlResponse) {
  const rawRows = sqlResponse?.Envelope?.Body?.executeSQLQueryResponse?.return?.row
  if (!rawRows) return []
  return Array.isArray(rawRows) ? rawRows : [rawRows]
}

/**
 * Performs predictive lookup across both Directory Numbers (numplan.dnorpattern)
 * and Enterprise Alternate Numbers (alternatenumber.dnderived).
 *
 * @param {string} host - Target CUCM Publisher FQDN.
 * @param {string} query - Partial or full DN / EAN search string (minimum 2 chars).
 * @returns {Promise<Array<{pattern: string, partition: string, description: string, ean: string, matchType: 'DN'|'EAN'}>>} Matching line candidates.
 */
export async function searchLineSuggestions(host, query) {
  const cleanQuery = sanitizeSqlLiteral(query)
  if (cleanQuery.length < 2) {
    return []
  }

  const sql = `
    SELECT FIRST 15
      np.dnorpattern AS pattern,
      NVL(rp.name, '') AS partition,
      NVL(np.description, '') AS description,
      NVL(an.dnderived, '') AS ean
    FROM numplan AS np
    LEFT JOIN routepartition AS rp ON np.fkroutepartition = rp.pkid
    LEFT JOIN alternatenumber AS an
      ON an.fknumplan = np.pkid
      AND an.tkglobalnumber = 100
      AND an.istemplate = 'f'
    WHERE np.tkpatternusage = 2
      AND (np.dnorpattern LIKE '%${cleanQuery}%' OR an.dnderived LIKE '%${cleanQuery}%')
    ORDER BY
      CASE
        WHEN np.dnorpattern = '${cleanQuery}' OR an.dnderived = '${cleanQuery}' THEN 0
        WHEN np.dnorpattern LIKE '${cleanQuery}%' OR an.dnderived LIKE '${cleanQuery}%' THEN 1
        ELSE 2
      END,
      np.dnorpattern,
      rp.name
  `

  const res = await axlRequest(host, xml.xmlExecuteSql(sql))
  const rows = extractSqlRows(res)

  return rows.map((row) => {
    const pattern = String(row.pattern || '').trim()
    const partition = String(row.partition || '').trim()
    const description = String(row.description || '').trim()
    const ean = String(row.ean || '').trim()
    const isDnMatch = pattern.toLowerCase().includes(cleanQuery.toLowerCase())

    return {
      pattern,
      partition,
      description,
      ean,
      matchType: isDnMatch ? 'DN' : 'EAN',
    }
  })
}

/**
 * Retrieves associated phones, models, end users, KEM expansion modules (via 1 SQL query),
 * and live registration status + IP addresses (via 1 RISPort query) for a resolved DN + partition.
 *
 * @param {string} host - Target CUCM Publisher FQDN.
 * @param {string} targetPattern - Exact or partial DN / EAN to resolve.
 * @param {string} [targetPartition=''] - Optional exact Route Partition name from autocomplete selection.
 * @returns {Promise<Object|null>} Line summary with enriched device list, candidate list if ambiguous, or null if not found.
 */
export async function getLineWithDevices(host, targetPattern, targetPartition = '') {
  try {
    const cleanInput = String(targetPattern || '').trim()
    if (!cleanInput) return null

    let resolvedPattern = cleanInput
    let resolvedPartition = String(targetPartition || '').trim()
    let resolvedEan = ''

    // If partition wasn't explicitly chosen via autocomplete, resolve exact DN/EAN via SQL #1
    if (!resolvedPartition) {
      const candidates = await searchLineSuggestions(host, cleanInput)
      if (candidates.length === 0) {
        return null
      }

      const exactMatches = candidates.filter((c) => c.pattern.toLowerCase() === cleanInput.toLowerCase() || c.ean.toLowerCase() === cleanInput.toLowerCase())

      const pool = exactMatches.length > 0 ? exactMatches : candidates

      // If multiple distinct lines/partitions match, return candidates for user disambiguation
      if (pool.length > 1) {
        return {
          ambiguous: true,
          query: cleanInput,
          candidates: pool,
          devices: [],
        }
      }

      const single = pool.at(0)
      resolvedPattern = single.pattern
      resolvedPartition = single.partition
      resolvedEan = single.ean
    }

    const safePattern = sanitizeSqlLiteral(resolvedPattern)
    const safePartition = sanitizeSqlLiteral(resolvedPartition)
    const partitionCondition = safePartition ? `rp.name = '${safePartition}'` : `(rp.name IS NULL OR rp.name = '')`

    // SQL #2: Fetch all associated devices, models, owners, and KEM expansion modules in one query
    const devicesSql = `
      SELECT
        d.name AS name,
        NVL(d.description, '') AS description,
        NVL(tm.name, 'Unknown') AS model,
        NVL(eu.userid, '') AS userid,
        aom.moduleindex AS moduleindex,
        NVL(tam.name, '') AS kem
      FROM numplan AS np
      LEFT JOIN routepartition AS rp ON np.fkroutepartition = rp.pkid
      INNER JOIN devicenumplanmap AS dnpm ON dnpm.fknumplan = np.pkid
      INNER JOIN device AS d ON dnpm.fkdevice = d.pkid
      LEFT JOIN typemodel AS tm ON d.tkmodel = tm.enum
      LEFT JOIN enduser AS eu ON d.fkenduser = eu.pkid
      LEFT JOIN deviceaddonmodulemap AS aom ON aom.fkdevice = d.pkid
      LEFT JOIN typemodel AS tam ON aom.tkmodel = tam.enum
      WHERE np.tkpatternusage = 2
        AND np.dnorpattern = '${safePattern}'
        AND ${partitionCondition}
      ORDER BY d.name, aom.moduleindex
    `

    const sqlRes = await axlRequest(host, xml.xmlExecuteSql(devicesSql))
    const rawDeviceRows = extractSqlRows(sqlRes)

    // Group rows by device name (since a phone can have 0..3 KEM expansion modules)
    const deviceMap = new Map()
    for (const row of rawDeviceRows) {
      const name = String(row.name || '').trim()
      if (!name) continue

      if (!deviceMap.has(name)) {
        deviceMap.set(name, {
          name,
          description: String(row.description || '').trim(),
          model: String(row.model || 'Unknown').trim(),
          userId: String(row.userid || '').trim(),
          kemModules: [],
        })
      }

      const kemModel = String(row.kem || '').trim()
      if (kemModel) {
        deviceMap.get(name).kemModules.push({
          index: Number(row.moduleindex || 0),
          model: kemModel,
        })
      }
    }

    const groupedDevices = [...deviceMap.values()]
    if (groupedDevices.length === 0) {
      return {
        pattern: resolvedPattern,
        partition: resolvedPartition || 'None',
        ean: resolvedEan,
        devices: [],
        timestamp: new Date().toLocaleString('ru-RU'),
      }
    }

    // 1 RISPort query: fetch live registration status and IP addresses for found devices
    const deviceNames = groupedDevices.map((d) => d.name)
    const risRes = await risRequest(host, xml.xmlRisStatus(deviceNames))

    const risReturn = risRes.Envelope?.Body?.selectCmDeviceResponse?.selectCmDeviceReturn
    const nodes = risReturn?.SelectCmDeviceResult?.CmNodes?.item || []

    const statusMap = nodes.flatMap((node) => {
      const items = node.CmDevices?.item || []
      return Array.isArray(items) ? items : [items]
    })

    const devices = groupedDevices.map((dev) => {
      const info = statusMap.find((item) => (item.Name || item.name) === dev.name)
      const rawDesc = String(info?.Description || dev.description || '').trim()

      let user = dev.userId || 'None'
      const model = dev.model || info?.Model || 'Unknown'

      if (user === 'None' && rawDesc) {
        user = rawDesc.includes('-') ? rawDesc.split('-').at(0).trim() : rawDesc
      }

      const ipItem = info?.IPAddress?.item
      const ipObj = Array.isArray(ipItem) ? ipItem.at(0) : ipItem
      const ip = ipObj?.IP || (typeof ipObj === 'string' ? ipObj : 'N/A')

      const sortedKems = dev.kemModules
        .sort((a, b) => a.index - b.index)
        .slice(0, 3)
        .map((k) => k.model)

      return {
        name: dev.name,
        model,
        status: info?.Status || 'Unknown',
        ip,
        user,
        kemCount: sortedKems.length,
        kemModels: sortedKems,
      }
    })

    return {
      pattern: resolvedPattern,
      partition: resolvedPartition || 'None',
      ean: resolvedEan,
      devices,
      timestamp: new Date().toLocaleString('ru-RU'),
    }
  } catch (error) {
    logger.error(`AXL line lookup error for pattern "${targetPattern}" on ${host}`, error)
    throw error
  }
}
