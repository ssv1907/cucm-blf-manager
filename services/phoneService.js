// services/phoneService.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { axlRequest } from './cucmClient.js'
import * as xml from './soapTemplates.js'
import { logger } from './logger.js'

const PHONE_CACHE_TTL_MS = 3 * 60 * 1000 // 3 minutes

/**
 * In-memory cache of raw CUCM phone objects keyed by "host:deviceName".
 * @type {Map<string, {data: Object, expiresAt: number}>}
 */
const phoneCache = new Map()

/**
 * In-memory cache of phone button templates keyed by "host:templateName".
 * @type {Map<string, Array<Object>>}
 */
const templateCache = new Map()

/**
 * Extracts plain text from an XML node parsed by fast-xml-parser
 * (handles both primitive strings and objects with '#text' when XML attributes like uuid are present).
 *
 * @param {unknown} node - Parsed XML tag value.
 * @returns {string} Extracted text string.
 */
function extractXmlText(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'object') {
    return String(Reflect.get(node, '#text') ?? '').trim()
  }
  return String(node).trim()
}

/**
 * Retrieves a phone configuration object from CUCM with short-lived per-host caching.
 *
 * @param {string} host - Target CUCM Publisher FQDN.
 * @param {string} deviceName - CUCM device name (e.g., SEP..., CSF...).
 * @param {boolean} [forceRefresh=false] - Bypass cache and query CUCM directly.
 * @returns {Promise<Object|null>} Parsed CUCM phone object or null if not found.
 */
export async function getPhoneCached(host, deviceName, forceRefresh = false) {
  const cacheKey = `${host}:${deviceName}`
  const now = Date.now()
  const cached = phoneCache.get(cacheKey)

  if (!forceRefresh && cached && now < cached.expiresAt) {
    return cached.data
  }

  const jsonObj = await axlRequest(host, xml.xmlGetPhone(deviceName), true)
  const phone = jsonObj.Envelope?.Body?.getPhoneResponse?.return?.phone || null

  if (phone) {
    phoneCache.set(cacheKey, {
      data: phone,
      expiresAt: now + PHONE_CACHE_TTL_MS,
    })
  } else {
    phoneCache.delete(cacheKey)
  }

  return phone
}

/**
 * Invalidates the cached phone entry after an update operation.
 *
 * @param {string} host - Target CUCM Publisher FQDN.
 * @param {string} deviceName - CUCM device name.
 * @returns {void}
 */
export function invalidatePhoneCache(host, deviceName) {
  phoneCache.delete(`${host}:${deviceName}`)
}

/**
 * Retrieves and caches the button layout definitions for a CUCM phone button template.
 *
 * @param {string} host - Target CUCM Publisher FQDN.
 * @param {string} templateName - Phone button template name in CUCM.
 * @returns {Promise<Array<{buttonNumber: number|string, feature: string}>>} Button template definitions.
 */
async function getButtonTemplateCached(host, templateName) {
  const cleanTemplateName = extractXmlText(templateName)
  if (!cleanTemplateName) return []

  const cacheKey = `${host}:${cleanTemplateName}`
  if (templateCache.has(cacheKey)) {
    return templateCache.get(cacheKey)
  }

  const templateRes = await axlRequest(host, xml.xmlGetButtonTemplate(cleanTemplateName), true)
  const rawButtons = templateRes.Envelope?.Body?.getPhoneButtonTemplateResponse?.return?.phoneButtonTemplate?.buttons?.button
  const buttons = [].concat(rawButtons || [])

  if (buttons.length > 0) {
    templateCache.set(cacheKey, buttons)
  }

  return buttons
}

/**
 * Extracts the physical button count from a Key Expansion Module (KEM) model name.
 *
 * @param {string} [model=''] - KEM model description from CUCM.
 * @returns {number} Number of physical buttons on the expansion module (defaults to 14).
 */
function getKemSize(model = '') {
  const normalized = extractXmlText(model)
  if (normalized.includes('36-Button')) return 36
  if (normalized.includes('28-Button')) return 28
  if (normalized.includes('14-Button')) return 14
  const match = normalized.match(/(\d+)-Button/i)
  return match ? Number(match.at(1)) : 14
}
/**
 * Builds the complete physical button map for a device, including line mode, KEM screens,
 * local indices, BLF/Speed Dial slot numbers, and current configured values.
 *
 * @param {string} host - Target CUCM Publisher FQDN.
 * @param {string} deviceName - CUCM device name.
 * @param {boolean} [forceRefresh=false] - Whether to bypass the phone cache.
 * @returns {Promise<Object|null>} Detailed device button breakdown or null if device does not exist.
 */
export async function getDeviceButtons(host, deviceName, forceRefresh = false) {
  try {
    const phone = await getPhoneCached(host, deviceName, forceRefresh)
    if (!phone) return null

    const templateName = extractXmlText(phone.phoneTemplateName)
    const modelName = extractXmlText(phone.model)

    // Map configured BLF entries by their 1-based CUCM feature index
    const blfList = [].concat(phone.busyLampFields?.busyLampField || [])
    const blfMap = new Map(blfList.map((entry) => [Number(entry.index), entry]))

    // Map configured Speed Dial entries by their 1-based CUCM feature index
    const sdList = [].concat(phone.speedDials?.speedDial || [])
    const sdMap = new Map(sdList.map((entry) => [Number(entry.index), entry]))

    // Determine Line Mode (Enhanced = 10 base buttons, Session = 5 base buttons)
    const isEnhancedMode = Number(phone.vendorConfig?.lineMode) === 1
    const lineMode = isEnhancedMode ? 'Enhanced Line Mode' : 'Session Line Mode'
    const phoneLimit = isEnhancedMode ? 10 : 5

    // Connected Key Expansion Modules (0 to 3 modules sorted by module index)
    const resKEM = []
      .concat(phone.addOnModules?.addOnModule || [])
      .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
      .slice(0, 3)

    const kemSizes = resKEM.map((kem) => getKemSize(kem.model))
    const kemLimit = kemSizes.reduce((acc, size) => acc + size, 0)
    const totalPhysicalButtons = phoneLimit + kemLimit

    // Fetch button template and map features strictly within physical hardware limits
    const rawTemplateButtons = await getButtonTemplateCached(host, templateName)
    const templateMap = new Map(rawTemplateButtons.map((btn) => [Number(btn.buttonNumber), extractXmlText(btn.feature) || 'None']))

    const physicalButtons = []
    for (let btnNum = 1; btnNum <= totalPhysicalButtons; btnNum++) {
      physicalButtons.push({
        buttonNumber: btnNum,
        feature: templateMap.get(btnNum) || 'None',
      })
    }

    let blfSlotIndex = 1
    let sdSlotIndex = 1

    const buttons = physicalButtons.map((btn) => {
      const btnNum = btn.buttonNumber
      let featureDisplay = btn.feature

      if (btnNum === 1 && isEnhancedMode) {
        featureDisplay = 'Line (Fixed)'
      }

      // Calculate physical location: base phone or expansion module (Screen 1 / Screen 2)
      let location = 'Phone'
      let locationKind = 'phone'
      let screen = 'Phone'
      let screenNumber = 0
      let localIndex = btnNum

      if (btnNum > phoneLimit) {
        let offset = btnNum - phoneLimit
        let panelIdx = 0

        while (panelIdx < kemSizes.length && offset > kemSizes.at(panelIdx)) {
          offset -= kemSizes.at(panelIdx)
          panelIdx++
        }

        const currentPanelSize = kemSizes.at(panelIdx) || 14
        location = `Module ${panelIdx + 1}`
        locationKind = 'kem'
        localIndex = offset
        screenNumber = offset <= currentPanelSize / 2 ? 1 : 2
        screen = `Screen ${screenNumber}`
      }

      // Match configured details by feature slot index
      let details = null
      let featureIndex = null
      const fLower = featureDisplay.toLowerCase()

      if (fLower.includes('busy lamp field') || fLower.includes('blf')) {
        featureIndex = blfSlotIndex
        const data = blfMap.get(blfSlotIndex)
        details = {
          destination: extractXmlText(data?.blfDest),
          label: extractXmlText(data?.label),
          isEmpty: !data || (!extractXmlText(data?.blfDest) && !extractXmlText(data?.label)),
        }
        blfSlotIndex++
      } else if (fLower.includes('speed dial')) {
        featureIndex = sdSlotIndex
        const data = sdMap.get(sdSlotIndex)
        details = {
          destination: extractXmlText(data?.speedDialNumber),
          label: extractXmlText(data?.displayLabel),
          isEmpty: !data || (!extractXmlText(data?.speedDialNumber) && !extractXmlText(data?.displayLabel)),
        }
        sdSlotIndex++
      }

      return {
        number: btnNum,
        localIndex,
        featureIndex,
        location,
        locationKind,
        screen,
        screenNumber,
        feature: featureDisplay,
        details,
      }
    })

    return {
      deviceName: extractXmlText(phone.name) || deviceName,
      model: modelName,
      template: templateName,
      lineMode,
      totalButtons: totalPhysicalButtons,
      phoneLimit,
      totalBlfSlots: blfSlotIndex - 1,
      kemCount: resKEM.length,
      kemModels: resKEM.map((k) => extractXmlText(k.model)),
      buttons,
    }
  } catch (error) {
    logger.error(`Failed to retrieve device buttons for ${deviceName} on ${host}`, error)
    throw error
  }
}
