// Fonts for labels. Each name has a fallback list, so a font that a system does not have
// (for example Segoe UI, Consolas or Lucida Console on a Mac) still shows a close look-alike.

/** @type {Record<string, string>} name -> CSS font-family list */
export const FONT_STACKS = {
  'Tahoma': 'Tahoma, Verdana, sans-serif',
  'Verdana': 'Verdana, Geneva, sans-serif',
  'Arial': 'Arial, Helvetica, sans-serif',
  'Segoe UI': '"Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif',
  'Helvetica': 'Helvetica, Arial, sans-serif',
  'Times New Roman': '"Times New Roman", Times, serif',
  'Georgia': 'Georgia, "Times New Roman", serif',
  'Courier New': '"Courier New", Courier, monospace',
  'Consolas': 'Consolas, Menlo, Monaco, "Courier New", monospace',
  'Lucida Console': '"Lucida Console", Monaco, Menlo, "Courier New", monospace',
};

/** The font names offered in the Labels tab. */
export const FONT_NAMES = Object.keys(FONT_STACKS);

/**
 * CSS font-family list for a font name. Unknown names are used as given, with a generic fallback.
 * @param {string} name @returns {string}
 */
export function fontStack(name) {
  if (FONT_STACKS[name]) return FONT_STACKS[name];
  return /^[\w-]+$/.test(name) ? name + ', sans-serif' : `"${name.replace(/"/g, '')}", sans-serif`;
}
