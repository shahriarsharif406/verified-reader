// Decides which OCR words are "unsure". Pure functions, no DOM: used by the app and by the self-test.
//
// A word is flagged when ANY rule fires:
//   low-confidence        engine confidence below a threshold (numbers get a stricter one)
//   mixed-letters-digits  letters and digits in one token, e.g. "l0" or "5ize" (a classic OCR slip)
//   not-a-known-word      alphabetic word that is not in the bundled word list AND the engine is not very sure
//
// The defaults below were chosen on a separate "calibration" set of synthetic worksheets
// (see tests/ and report/), never on the evaluation set.

export const DEFAULT_PARAMS = {
  conf: 80,          // flag words below this engine confidence (0-100)
  numberBoost: 15,   // numbers must beat conf + numberBoost (a wrong digit is a wrong answer)
  dictBelow: 96,     // "not a known word" only counts when confidence is below this
  useMixed: true,
  useDictionary: true,
};

const ALLOWED_MIX = [
  /^\d+(st|nd|rd|th)$/i,                                   // 1st 22nd
  /^\d+([.,]\d+)?(kg|g|mg|km|m|cm|mm|ml|l|s|ms|min|h|hr|hrs|am|pm|%|x|c|f|°c|°f)$/i, // 5kg 10cm 4pm
  /^([A-Z][a-z]?\d*)+$/,                                   // H2O CO2 NaCl A4 Q1
  /^\d+:\d{2}(am|pm)?$/i,                                  // 4:20pm
];

const EDGE_PUNCT = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

export function core(text) {
  return text.replace(EDGE_PUNCT, "");
}

export function hasDigit(t) { return /\d/.test(t); }
export function hasLetter(t) { return /\p{L}/u.test(t); }

function isPlainAlpha(c) {
  return c.length > 0 && /^[\p{L}][\p{L}'’\-]*$/u.test(c);
}

function knownWord(c, dict) {
  const lower = c.toLowerCase();
  if (lower.includes("'") || lower.includes("’")) return true; // contractions: not judged
  const parts = lower.split("-").filter(Boolean);
  return parts.every((p) => p.length <= 2 || dict.has(p));
}

/**
 * @param {Array} words  doc.words (each: text, conf, startOfSentence)
 * @param {object} params
 * @param {Set<string>|null} dict lower-case word list, or null to skip that rule
 */
export function flagWords(words, params = DEFAULT_PARAMS, dict = null) {
  for (const w of words) {
    if (w.state === "fixed" || w.state === "confirmed") continue; // a person already checked it
    const flags = [];
    const c = core(w.text);
    const digit = hasDigit(c);
    const thr = params.conf + (digit ? params.numberBoost : 0);
    if (w.conf < thr) flags.push("low-confidence");
    if (params.useMixed && digit && hasLetter(c) && !ALLOWED_MIX.some((r) => r.test(c))) {
      flags.push("mixed-letters-digits");
    }
    if (params.useDictionary && dict && isPlainAlpha(c) && w.conf < params.dictBelow) {
      const looksLikeName = /^\p{Lu}/u.test(c) && !w.startOfSentence;
      const acronym = c.length >= 2 && c === c.toUpperCase();
      if (!looksLikeName && !acronym && !knownWord(c, dict)) flags.push("not-a-known-word");
    }
    w.flags = flags;
    w.state = flags.length ? "unsure" : "ok";
  }
  return words;
}

export const FLAG_REASON = {
  "low-confidence": "the reader was not sure what this word says",
  "mixed-letters-digits": "letters and digits are mixed, which often means a misread character",
  "not-a-known-word": "this is not in the built-in word list",
};

export async function loadDictionary(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("word list not available");
  const text = await res.text();
  return new Set(text.split("\n"));
}
