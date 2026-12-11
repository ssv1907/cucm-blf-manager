// services/translit.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

/**
 * Cyrillic-to-Latin character mapping for Cisco CUCM ASCII display labels.
 * @type {Map<string, string>}
 */
const CYRILLIC_TO_LATIN_MAP = new Map([
  ['а', 'a'],
  ['б', 'b'],
  ['в', 'v'],
  ['г', 'g'],
  ['д', 'd'],
  ['е', 'e'],
  ['ё', 'e'],
  ['ж', 'zh'],
  ['з', 'z'],
  ['и', 'i'],
  ['й', 'y'],
  ['к', 'k'],
  ['л', 'l'],
  ['м', 'm'],
  ['н', 'n'],
  ['о', 'o'],
  ['п', 'p'],
  ['р', 'r'],
  ['с', 's'],
  ['т', 't'],
  ['у', 'u'],
  ['ф', 'f'],
  ['х', 'h'],
  ['ц', 'ts'],
  ['ч', 'ch'],
  ['ш', 'sh'],
  ['щ', 'sch'],
  ['ы', 'y'],
  ['э', 'e'],
  ['ю', 'yu'],
  ['я', 'ya'],
])

/**
 * Transliterates Cyrillic text into ASCII characters while preserving original letter casing
 * and stripping hard/soft signs ('ь', 'ъ') that are invalid in Cisco CUCM asciiLabel fields.
 *
 * @param {string} input - Input string containing Cyrillic and/or Latin characters.
 * @returns {string} ASCII-safe transliterated string.
 */
export function translit(input) {
  return String(input ?? '')
    .split('')
    .map((char) => {
      const lower = char.toLowerCase()
      const mapped = CYRILLIC_TO_LATIN_MAP.get(lower) || char
      return char === char.toUpperCase() ? mapped.toUpperCase() : mapped
    })
    .join('')
    .replace(/[ЬьЪъ]/g, '')
}
