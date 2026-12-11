// services/soapTemplates.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { SOAP_HEAD, RIS_HEAD } from '../config/cucm.js'

const SOAP_TAIL = '</soapenv:Body></soapenv:Envelope>'

/**
 * Escapes special XML characters in dynamic parameter values.
 *
 * @param {unknown} value - Raw value to escape.
 * @returns {string} XML-safe string.
 */
function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/**
 * Builds an AXL executeSQLQuery SOAP envelope.
 *
 * @param {string} sql - Read-only SELECT SQL query for CUCM Informix database.
 * @returns {string} Complete SOAP XML envelope.
 */
export function xmlExecuteSql(sql) {
  return `${SOAP_HEAD}
    <ns:executeSQLQuery>
      <sql>${escapeXml(sql)}</sql>
    </ns:executeSQLQuery>${SOAP_TAIL}`
}

/**
 * Builds an AXL getPhone SOAP envelope for retrieving device buttons, BLF, Speed Dials, and KEM modules.
 *
 * @param {string} deviceName - CUCM device identifier (e.g., SEP001122334455).
 * @returns {string} Complete SOAP XML envelope.
 */
export function xmlGetPhone(deviceName) {
  return `${SOAP_HEAD}
    <ns:getPhone>
      <name>${escapeXml(deviceName)}</name>
      <returnedTags>
        <name/><description/><model/><phoneTemplateName/><vendorConfig/>
        <busyLampFields><busyLampField><blfDest/><label/><index/></busyLampField></busyLampFields>
        <speedDials><speedDial><speedDialNumber/><displayLabel/><index/></speedDial></speedDials>
        <addOnModules><addOnModule><model/><index/></addOnModule></addOnModules>
      </returnedTags>
    </ns:getPhone>${SOAP_TAIL}`
}

/**
 * Builds an AXL getPhoneButtonTemplate SOAP envelope.
 *
 * @param {string} templateName - Phone button template name in CUCM.
 * @returns {string} Complete SOAP XML envelope.
 */
export function xmlGetButtonTemplate(templateName) {
  return `${SOAP_HEAD}
    <ns:getPhoneButtonTemplate>
      <name>${escapeXml(templateName)}</name>
      <returnedTags>
        <name/>
        <buttons><button><feature/><buttonNumber/></button></buttons>
      </returnedTags>
    </ns:getPhoneButtonTemplate>${SOAP_TAIL}`
}

/**
 * Builds a RISPort selectCmDevice SOAP envelope to query live registration status and IP addresses.
 *
 * @param {string[]} deviceNames - List of CUCM device names.
 * @returns {string} Complete RISPort SOAP XML envelope.
 */
export function xmlRisStatus(deviceNames) {
  const itemsXml = deviceNames
    .map(
      (name) => `
        <soap:item>
          <soap:Item>${escapeXml(name)}</soap:Item>
        </soap:item>`,
    )
    .join('')

  return `${RIS_HEAD}
    <soapenv:Header/>
    <soapenv:Body>
      <soap:selectCmDevice>
        <soap:StateInfo></soap:StateInfo>
        <soap:CmSelectionCriteria>
          <soap:MaxReturnedDevices>2000</soap:MaxReturnedDevices>
          <soap:DeviceClass>Phone</soap:DeviceClass>
          <soap:Model>255</soap:Model>
          <soap:Status>Any</soap:Status>
          <soap:NodeName></soap:NodeName>
          <soap:SelectBy>Name</soap:SelectBy>
          <soap:SelectItems>${itemsXml}
          </soap:SelectItems>
          <soap:Protocol>Any</soap:Protocol>
          <soap:DownloadStatus>Any</soap:DownloadStatus>
        </soap:CmSelectionCriteria>
      </soap:selectCmDevice>
    </soapenv:Body>${SOAP_TAIL}`
}
