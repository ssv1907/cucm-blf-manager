// services/cucmClient.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { AXL_LOGIN, AXL_PASSWORD, SOAP_HEAD, RIS_HEAD, IS_PRODUCTION, CA_BUNDLE_PATH, DEBUG_SOAP } from '../config/cucm.js'
import { logger } from './logger.js'

const SOAP_TAIL = '</soapenv:Body></soapenv:Envelope>'
const LOCAL_CERTS_DIR = path.resolve('certs')
const CERT_EXTENSIONS = new Set(['.pem', '.crt', '.cer'])

const ARRAY_TAGS = new Set(['row', 'line', 'item', 'addOnModule', 'button', 'busyLampField', 'speeddial'])

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
})

/**
 * Reads all PEM/CRT/CER certificate files from the local ./certs directory for development use.
 *
 * @returns {Buffer[]} Array of certificate file buffers.
 */
function loadLocalDevCerts() {
  if (!fs.existsSync(LOCAL_CERTS_DIR)) return []

  return fs
    .readdirSync(LOCAL_CERTS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && CERT_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => fs.readFileSync(path.join(LOCAL_CERTS_DIR, entry.name)))
}

/**
 * Creates an HTTPS agent with strict TLS verification.
 * In development, automatically loads all certificates from ./certs if present;
 * otherwise falls back to CA_BUNDLE_PATH or Node.js default trust store.
 *
 * @returns {https.Agent} Configured Node.js HTTPS agent.
 */
function createHttpsAgent() {
  if (!IS_PRODUCTION) {
    const localCerts = loadLocalDevCerts()
    if (localCerts.length > 0) {
      return new https.Agent({
        ca: localCerts,
        rejectUnauthorized: true,
      })
    }
  }

  if (CA_BUNDLE_PATH && fs.existsSync(CA_BUNDLE_PATH)) {
    return new https.Agent({
      ca: fs.readFileSync(CA_BUNDLE_PATH),
      rejectUnauthorized: true,
    })
  }

  return new https.Agent({
    rejectUnauthorized: true,
  })
}

const httpsAgent = createHttpsAgent()

/**
 * Extracts the AXL operation name from an XML envelope (e.g. <ns:executeSQLQuery> -> "executeSQLQuery").
 *
 * @param {string} xml - Complete SOAP XML envelope.
 * @returns {string} Detected AXL operation name or empty string.
 */
function extractAxlAction(xml) {
  const match = String(xml || '').match(/<ns:([A-Za-z0-9_]+)\b/)
  return match?.at(1) || ''
}

/**
 * Sends a low-level SOAP POST request to a CUCM endpoint (AXL or RISPort) on port 8443
 * and parses the XML response into a JavaScript object.
 *
 * @param {Object} params - Request configuration.
 * @param {string} params.host - FQDN of the CUCM server.
 * @param {string} params.path - Endpoint path (/axl/ or /realtimeservice2/services/RISService70).
 * @param {string} params.soapAction - Value for the SOAPAction HTTP header.
 * @param {string} params.envelope - Complete XML SOAP envelope.
 * @returns {Promise<Object>} Parsed SOAP response object.
 */
function sendSoapRequest({ host, path, soapAction, envelope }) {
  if (!AXL_LOGIN || !AXL_PASSWORD) {
    return Promise.reject(new Error('AXL_LOGIN or AXL_PASSWORD is missing in environment variables'))
  }

  const authHeader = `Basic ${Buffer.from(`${AXL_LOGIN}:${AXL_PASSWORD}`).toString('base64')}`
  const bodyBuffer = Buffer.from(envelope, 'utf8')

  if (DEBUG_SOAP) {
    logger.debug(`SOAP Request -> https://${host}:8443${path} [${soapAction}]`, { body: envelope })
  }

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: host,
        port: 8443,
        path,
        method: 'POST',
        agent: httpsAgent,
        headers: {
          Authorization: authHeader,
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: `"${soapAction}"`,
          'Content-Length': bodyBuffer.length,
        },
        timeout: 15000,
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const responseXml = Buffer.concat(chunks).toString('utf8')

          if (DEBUG_SOAP) {
            logger.debug(`SOAP Response <- https://${host}:8443${path} [${res.statusCode}]`, {
              body: responseXml,
            })
          }

          let parsed = {}
          try {
            parsed = xmlParser.parse(responseXml)
          } catch (parseErr) {
            return reject(new Error(`Failed to parse SOAP XML from ${host}: ${parseErr.message}`))
          }

          const fault = parsed?.Envelope?.Body?.Fault
          if (fault || (res.statusCode && res.statusCode >= 400)) {
            const faultText = fault?.faultstring || fault?.detail?.axlError?.axlMessage || `HTTP ${res.statusCode}`
            return reject(new Error(`CUCM SOAP Error (${host}): ${faultText}`))
          }

          resolve(parsed)
        })
      },
    )

    req.on('timeout', () => {
      req.destroy(new Error(`SOAP request timeout to ${host}:8443${path}`))
    })

    req.on('error', (err) => {
      reject(err)
    })

    req.write(bodyBuffer)
    req.end()
  })
}

/**
 * Executes an AXL SOAP request against /axl/ on port 8443.
 *
 * @param {string} host - FQDN of the CUCM server.
 * @param {string} envelopeXml - Complete SOAP XML envelope.
 * @returns {Promise<Object>} Parsed SOAP response object.
 */
export async function axlRequest(host, envelopeXml) {
  if (!SOAP_HEAD) {
    throw new Error('SOAP_HEAD is missing in environment variables')
  }

  const action = extractAxlAction(envelopeXml)
  const soapAction = action ? `CUCM:DB ver=15.0 ${action}` : 'CUCM:DB ver=15.0'

  return sendSoapRequest({
    host,
    path: '/axl/',
    soapAction,
    envelope: envelopeXml,
  })
}

/**
 * Executes a RISPort SOAP request for real-time device registration status on port 8443.
 *
 * @param {string} host - FQDN of the CUCM server.
 * @param {string} envelopeXml - Complete RISPort SOAP XML envelope.
 * @returns {Promise<Object>} Parsed SOAP response object.
 */
export async function risRequest(host, envelopeXml) {
  if (!RIS_HEAD) {
    throw new Error('RIS_HEAD is missing in environment variables')
  }

  return sendSoapRequest({
    host,
    path: '/realtimeservice2/services/RISService70',
    soapAction: 'selectCmDeviceExt',
    envelope: envelopeXml,
  })
}

/**
 * Updates BLF buttons on a target phone in CUCM via updatePhone.
 *
 * @param {Object} params - Update parameters.
 * @param {string} params.host - FQDN of the CUCM server.
 * @param {string} params.phoneName - Device name (e.g., SEP001122334455).
 * @param {Array<{blfDest: string, label: string, asciiLabel?: string, index: number}>} params.blfEntries - Prepared BLF entries from mapExcelToDeviceButtons().
 * @returns {Promise<Object>} Parsed SOAP response object.
 */
export async function updatePhoneBlf({ host, phoneName, blfEntries }) {
  if (!SOAP_HEAD) {
    throw new Error('SOAP_HEAD is missing in environment variables')
  }

  const escapeXml = (str) =>
    String(str || '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;')

  const blfXmlItems = blfEntries
    .map(
      (entry) => `
      <busyLampField>
        <blfDest>${escapeXml(entry.blfDest)}</blfDest>
        <label>${escapeXml(entry.label)}</label>
        <asciiLabel>${escapeXml(entry.asciiLabel || entry.label)}</asciiLabel>
        <index>${Number(entry.index)}</index>
      </busyLampField>`,
    )
    .join('')

  const envelopeXml = `${SOAP_HEAD}
    <ns:updatePhone>
      <name>${escapeXml(phoneName)}</name>
      <busyLampFields>${blfXmlItems}</busyLampFields>
    </ns:updatePhone>${SOAP_TAIL}`

  return axlRequest(host, envelopeXml)
}
