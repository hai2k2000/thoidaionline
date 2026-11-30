// Accent-insensitive highlighting that mirrors public.db_search_fold on the server.

/** Fold one character: lowercase, strip Vietnamese diacritics, đ -> d. Always returns one character. */
function foldChar(char) {
  const folded = char.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace("đ", "d");
  return folded.length === 1 ? folded : char.toLowerCase();
}

/** @param {string} text */
export function foldSearchText(text) {
  return Array.from(text ?? "", foldChar).join("").replace(/\s+/g, " ").trim();
}

/**
 * Character ranges [start, end) in `text` that match any word of `query`, ignoring case and accents.
 * @param {string} text
 * @param {string} query
 * @returns {Array<[number, number]>}
 */
export function highlightRanges(text, query) {
  const chars = Array.from(text ?? "");
  const folded = chars.map(foldChar).join("");
  const tokens = foldSearchText(query ?? "").split(" ").filter(Boolean);
  const marks = new Array(chars.length).fill(false);
  for (const token of tokens) {
    let from = folded.indexOf(token);
    while (from !== -1) {
      for (let index = from; index < from + token.length; index += 1) marks[index] = true;
      from = folded.indexOf(token, from + token.length);
    }
  }
  const ranges = [];
  let start = -1;
  let offset = 0;
  const offsets = chars.map((char) => { const value = offset; offset += char.length; return value; });
  for (let index = 0; index <= chars.length; index += 1) {
    if (index < chars.length && marks[index]) { if (start === -1) start = index; }
    else if (start !== -1) { ranges.push([offsets[start], index < chars.length ? offsets[index] : offset]); start = -1; }
  }
  return ranges;
}
