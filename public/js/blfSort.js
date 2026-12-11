// public/js/blfSort.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

/**
 * Reveals the "Review ->" button inside the active BLF editor toolbar.
 *
 * @param {HTMLElement} editorRoot - Root element with [data-blf-editor].
 * @returns {void}
 */
export function markEditorDirty(editorRoot) {
  const submitBtn = editorRoot.querySelector('[data-submit-inline-preview]')
  if (submitBtn) {
    submitBtn.classList.remove('hidden')
  }
}

/**
 * Swaps BLF destination and label values between two BLF table rows.
 *
 * @param {HTMLTableRowElement} rowA - Source BLF row.
 * @param {HTMLTableRowElement} rowB - Target BLF row.
 * @returns {void}
 */
export function swapBlfRows(rowA, rowB) {
  const destA = rowA.querySelector('[data-blf-dest]')
  const labelA = rowA.querySelector('[data-blf-label]')
  const destB = rowB.querySelector('[data-blf-dest]')
  const labelB = rowB.querySelector('[data-blf-label]')

  if (!destA || !labelA || !destB || !labelB) return

  const tmpDest = destA.value
  const tmpLabel = labelA.value

  destA.value = destB.value
  labelA.value = labelB.value
  destB.value = tmpDest
  labelB.value = tmpLabel
}

/**
 * Checks whether a BLF table row belongs to a Key Expansion Module rather than the base phone.
 *
 * @param {HTMLTableRowElement} row - BLF table row element.
 * @returns {boolean} True when the row is located on a KEM module.
 */
function isKemRow(row) {
  const locationKind = row.getAttribute('data-location-kind')
  if (locationKind) {
    return locationKind === 'kem'
  }
  const location = (row.getAttribute('data-location') || '').toLowerCase()
  return location !== 'phone' && location !== 'телефон'
}

/**
 * Returns sort priority for a KEM screen (0 for Screen 1, 1 otherwise).
 *
 * @param {HTMLTableRowElement} row - BLF table row element.
 * @returns {number} Screen sort rank.
 */
function getScreenRank(row) {
  const screenNumber = row.getAttribute('data-screen-number')
  if (screenNumber) {
    return Number(screenNumber) === 1 ? 0 : 1
  }
  const screen = row.getAttribute('data-screen') || ''
  return screen === 'Screen 1' || screen === 'Экран 1' ? 0 : 1
}

/**
 * Sorts BLF entries located exclusively on Key Expansion Modules,
 * leaving VIP buttons on the base phone untouched.
 *
 * @param {HTMLElement} editorRoot - Root element with [data-blf-editor].
 * @param {'screens'|'sequential'} mode - 'screens' fills all Screen 1 slots first then Screen 2; 'sequential' fills top-to-bottom.
 * @returns {void}
 */
export function sortPanelBlfRows(editorRoot, mode) {
  const allBlfRows = [...editorRoot.querySelectorAll('[data-blf-row]')]
  const panelRows = allBlfRows.filter(isKemRow)
  if (panelRows.length === 0) return

  const entries = panelRows
    .map((row) => ({
      dest: (row.querySelector('[data-blf-dest]')?.value || '').trim(),
      label: (row.querySelector('[data-blf-label]')?.value || '').trim(),
    }))
    .filter((item) => item.dest || item.label)
    .sort((a, b) => {
      const keyA = a.label || a.dest
      const keyB = b.label || b.dest
      return keyA.localeCompare(keyB, 'ru', { sensitivity: 'base' })
    })

  const targetSlots = [...panelRows]
  if (mode === 'screens') {
    targetSlots.sort((a, b) => {
      const screenRankA = getScreenRank(a)
      const screenRankB = getScreenRank(b)
      if (screenRankA !== screenRankB) return screenRankA - screenRankB
      return Number(a.getAttribute('data-feature-index')) - Number(b.getAttribute('data-feature-index'))
    })
  }

  targetSlots.forEach((row, idx) => {
    const destInput = row.querySelector('[data-blf-dest]')
    const labelInput = row.querySelector('[data-blf-label]')
    const item = entries.at(idx)

    if (destInput) destInput.value = item ? item.dest : ''
    if (labelInput) labelInput.value = item ? item.label : ''
  })

  markEditorDirty(editorRoot)
}
