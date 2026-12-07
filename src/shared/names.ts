// The desk recognises a returning customer by name, and the same name is typed
// in more than one way: the alef carries a hamza or not, the last letter is a
// yaa or an alef maqsura, a taa marbuta is written as a haa, and tatweel,
// diacritics and a double space creep in. All of those are one person, so a name
// is compared by this key rather than character for character.

const TATWEEL_AND_JOINERS = /[\u0640\u200c\u200d]/g
const ARABIC_MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/g
const ALEF_FORMS = /[\u0622\u0623\u0625\u0671]/g

/** The folding used to decide whether two typed names are the same customer. */
export function nameKey(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(TATWEEL_AND_JOINERS, '')
    .replace(ARABIC_MARKS, '')
    .replace(ALEF_FORMS, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .replace(/\u0629/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim()
}
