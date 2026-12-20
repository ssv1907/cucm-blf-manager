// public/js/blfEditor.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { sortPanelBlfRows } from './blfSort.js'
import { initBlfCellInteractions } from './blfDragDrop.js'

/**
 * Renders a safe plain-text error banner inside a device container using DOM textContent.
 *
 * @param {HTMLElement} container - Target device details container.
 * @param {string} message - Error text to display safely.
 * @returns {void}
 */
function renderDeviceError(container, message) {
  const box = document.createElement('div')
  box.className = 'mt-3 p-4 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 rounded-2xl border border-rose-200 dark:border-rose-500/20 text-sm'
  box.textContent = message
  container.replaceChildren(box)
}

/**
 * Serializes all BLF rows from the editor and submits them to POST /preview-inline.
 *
 * @param {HTMLElement} editorRoot - Root element with [data-blf-editor].
 * @returns {void}
 */
function submitInlinePreview(editorRoot) {
  const form = editorRoot.querySelector('[data-inline-preview-form]')
  const payloadInput = form?.querySelector('input[name="blfPayload"]')
  if (!form || !payloadInput) return

  const rows = [...editorRoot.querySelectorAll('[data-blf-row]')]
  const payload = rows.map((row) => ({
    index: Number(row.getAttribute('data-feature-index')),
    blfDest: (row.querySelector('[data-blf-dest]')?.value || '').trim(),
    label: (row.querySelector('[data-blf-label]')?.value || '').trim(),
  }))

  payloadInput.value = JSON.stringify(payload)
  form.submit()
}

/**
 * Initializes focus-view device expansion ("Buttons" <-> "Exit"), cell interactions,
 * KEM panel sorting, and inline verification form submission.
 *
 * @param {{ openImportForDevice: (deviceName: string) => void }} omniboxApi - Omnibox controller API.
 * @returns {void}
 */
export function initBlfEditor(omniboxApi) {
  initBlfCellInteractions()

  document.addEventListener('click', async (event) => {
    const loadBtn = event.target.closest('[data-load-device]')
    if (loadBtn) {
      const deviceName = loadBtn.getAttribute('data-load-device')
      const host = loadBtn.getAttribute('data-host') || ''
      const container = document.querySelector(`[data-device-container="${CSS.escape(deviceName)}"]`)
      const allCards = [...document.querySelectorAll('[data-device-card]')]
      if (!container) return

      if (container.innerHTML.trim() !== '') {
        container.innerHTML = ''
        allCards.forEach((card) => card.classList.remove('hidden'))
        loadBtn.innerHTML = '<span>Buttons</span>'
        loadBtn.classList.remove('border-rose-300', 'dark:border-rose-500/40', 'text-rose-600', 'dark:text-rose-400')
        return
      }

      loadBtn.disabled = true
      loadBtn.innerHTML = '<span>Loading...</span>'

      try {
        const url = `/device-details/${encodeURIComponent(deviceName)}?host=${encodeURIComponent(host)}`
        const response = await fetch(url)
        const payload = await response.text()

        if (!response.ok) {
          renderDeviceError(container, payload || `HTTP ${response.status}`)
          loadBtn.innerHTML = '<span>Buttons</span>'
          return
        }

        container.innerHTML = payload

        allCards.forEach((card) => {
          if (card.getAttribute('data-device-card') !== deviceName) {
            card.classList.add('hidden')
          }
        })

        loadBtn.innerHTML = '<span>Exit</span>'
        loadBtn.classList.add('border-rose-300', 'dark:border-rose-500/40', 'text-rose-600', 'dark:text-rose-400')
      } catch (err) {
        renderDeviceError(container, `Network error: ${err.message}`)
        loadBtn.innerHTML = '<span>Buttons</span>'
      } finally {
        loadBtn.disabled = false
      }
      return
    }

    const sortBtn = event.target.closest('[data-sort-blf]')
    if (sortBtn) {
      const editorRoot = sortBtn.closest('[data-blf-editor]')
      const mode = sortBtn.getAttribute('data-sort-blf')
      if (editorRoot && (mode === 'screens' || mode === 'sequential')) {
        sortPanelBlfRows(editorRoot, mode)
      }
      return
    }

    const submitInlineBtn = event.target.closest('[data-submit-inline-preview]')
    if (submitInlineBtn) {
      const editorRoot = submitInlineBtn.closest('[data-blf-editor]')
      if (editorRoot) submitInlinePreview(editorRoot)
      return
    }

    const selectImportBtn = event.target.closest('[data-select-for-import]')
    if (selectImportBtn) {
      const deviceName = selectImportBtn.getAttribute('data-select-for-import')
      if (deviceName) omniboxApi.openImportForDevice(deviceName)
    }
  })
}
