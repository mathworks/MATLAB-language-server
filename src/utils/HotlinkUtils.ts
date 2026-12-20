// Copyright 2026 The MathWorks, Inc.

// Only the tags MATLAB emits, so displayed values such as <missing> and <undefined> are kept
const HOTLINK_MARKUP = /<\/?strong>|<a\s[^>]*>|<\/a>/gi

/**
 * Removes the bold and hyperlink markup MATLAB adds to displayed output, such as table headers
 * and class names, for clients that show the text as plain text. Some display functions, like
 * datatipinfo, emit this markup even when hot links are turned off.
 *
 * @param text The displayed output
 * @returns The output without the markup
 */
export function stripHotlinkMarkup (text: string): string {
    return text.replace(HOTLINK_MARKUP, '')
}
