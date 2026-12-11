// public/js/suggest.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

/**
 * Escapes HTML special characters for safe rendering inside suggestion dropdown items.
 *
 * @param {unknown} value - Raw text value.
 * @returns {string} HTML-safe string.
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Initializes predictive DN / EAN line autocomplete on the search input.
 *
 * @param {Object} elements - DOM references from the omnibox.
 * @param {HTMLElement|null} elements.container - Root omnibox container for outside-click detection.
 * @param {HTMLSelectElement|null} elements.hostSelect - Active CUCM cluster selector.
 * @param {HTMLFormElement|null} elements.searchForm - Line search form.
 * @param {HTMLInputElement|null} elements.patternInput - Search text input.
 * @param {HTMLInputElement|null} elements.partitionInput - Hidden Route Partition input.
 * @param {HTMLElement|null} elements.dropdown - Suggestions dropdown container.
 * @returns {{ hide: () => void }} Public helper to close the dropdown externally.
 */
export function initSuggest({ container, hostSelect, searchForm, patternInput, partitionInput, dropdown }) {
  let suggestTimer = null
  let activeAbortController = null

  /**
   * Hides and clears the predictive autocomplete dropdown.
   *
   * @returns {void}
   */
  function hide() {
    if (!dropdown) return
    dropdown.classList.add('hidden')
    dropdown.innerHTML = ''
  }

  /**
   * Renders predictive DN / EAN line candidates inside the dropdown list.
   *
   * @param {Array<{pattern: string, partition: string, description: string, ean: string, matchType: string}>} items - Candidates from /api/suggest.
   * @returns {void}
   */
  function render(items) {
    if (!dropdown) return
    if (!Array.isArray(items) || items.length === 0) {
      hide()
      return
    }

    dropdown.innerHTML = items
      .map((item) => {
        const safePattern = escapeHtml(item.pattern)
        const safePartition = escapeHtml(item.partition)
        const safeDesc = escapeHtml(item.description)
        const safeEan = escapeHtml(item.ean)

        return `
          <button
            type="button"
            data-suggest-pattern="${safePattern}"
            data-suggest-partition="${safePartition}"
            class="w-full text-left px-4 py-2.5 hover:bg-indigo-50/70 dark:hover:bg-indigo-500/15 border-b last:border-b-0 border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div class="flex items-center gap-2 flex-wrap min-w-0">
              <span class="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">${safePattern}</span>
              ${safeEan ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">EAN: ${safeEan}</span>` : ''}
              ${safePartition ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">${safePartition}</span>` : ''}
              ${safeDesc ? `<span class="text-xs text-slate-600 dark:text-slate-300 truncate">— ${safeDesc}</span>` : ''}
            </div>
            <span class="text-[11px] font-medium text-slate-400 shrink-0">${escapeHtml(item.matchType)}</span>
          </button>`
      })
      .join('')

    dropdown.classList.remove('hidden')
  }

  /**
   * Fetches predictive line suggestions from /api/suggest for the active CUCM host.
   *
   * @param {string} query - Partial DN or EAN input.
   * @returns {Promise<void>}
   */
  async function fetchSuggestions(query) {
    if (activeAbortController) {
      activeAbortController.abort()
    }
    activeAbortController = new AbortController()

    const host = hostSelect?.value || ''
    const url = `/api/suggest?host=${encodeURIComponent(host)}&q=${encodeURIComponent(query)}`

    try {
      const response = await fetch(url, { signal: activeAbortController.signal })
      if (!response.ok) return
      const data = await response.json()
      render(data.suggestions || [])
    } catch (err) {
      if (err.name !== 'AbortError') {
        hide()
      }
    }
  }

  if (patternInput) {
    patternInput.addEventListener('input', () => {
      if (partitionInput) partitionInput.value = ''
      const query = patternInput.value.trim()

      clearTimeout(suggestTimer)
      if (query.length < 2) {
        hide()
        return
      }

      suggestTimer = setTimeout(() => fetchSuggestions(query), 250)
    })

    patternInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hide()
    })
  }

  if (hostSelect) {
    hostSelect.addEventListener('change', () => {
      if (partitionInput) partitionInput.value = ''
      const query = (patternInput?.value || '').trim()
      if (query.length >= 2) {
        fetchSuggestions(query)
      } else {
        hide()
      }
    })
  }

  if (dropdown) {
    dropdown.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-suggest-pattern]')
      if (!btn || !patternInput || !searchForm) return

      patternInput.value = btn.getAttribute('data-suggest-pattern') || ''
      if (partitionInput) {
        partitionInput.value = btn.getAttribute('data-suggest-partition') || ''
      }
      hide()
      searchForm.submit()
    })
  }

  document.addEventListener('click', (event) => {
    if (container && !container.contains(event.target)) {
      hide()
    }
  })

  return { hide }
}
