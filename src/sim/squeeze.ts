/**
 * How Logic writes names on a control surface.
 * Marks as in logic.ts: [manual], [measured], [guess].
 */

const SPELLED: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ø: 'oe', œ: 'oe', ß: 'ss', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', Ø: 'Oe', Œ: 'Oe' };

/** The display has 7-bit letters only: ä becomes ae, á becomes a [manual]. Anything else becomes "?" [guess]. */
export function plain(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[äöüøœßÄÖÜØŒ]/g, (letter) => SPELLED[letter] ?? letter)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\x20-\x7e]/gu, '?');
}

/**
 * A track name in six letters. "name\short" shows "short" [manual].
 *
 * The rule itself is a [guess], made to fit every name we know: Absolute Zero
 * AbsZer, Deluxe Classic DelCls, Studio Grand StdGrn, Audio 1 Audio1
 * [measured], and "My very long track name" TrckNm [manual]. Do not build on it.
 */
export function squeeze(name: string): string {
  const own = name.lastIndexOf('\\');
  if (own >= 0) return plain(name.slice(own + 1)).slice(0, 6);
  const text = plain(name).trim();
  if (text.length <= 6) return text;
  const words = text.split(/\s+/).slice(-2).map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  const tooLong = () => words.join('').length > 6;

  // First vowels go, from the right: a, i, o, u, and an e that closes a word.
  for (let w = words.length - 1; w >= 0; w--) {
    for (let i = (words[w] ?? '').length - 1; i > 0 && tooLong(); i--) {
      const word = words[w] ?? '';
      const letter = word[i] ?? '';
      if (/[aiou]/i.test(letter) || (/e/i.test(letter) && i === word.length - 1)) words[w] = word.slice(0, i) + word.slice(i + 1);
    }
  }
  // Then the longest word loses its last letter, again and again.
  while (tooLong()) {
    let longest = 0;
    words.forEach((word, w) => {
      if (word.length >= (words[longest] ?? '').length) longest = w;
    });
    words[longest] = (words[longest] ?? '').slice(0, -1);
  }
  return words.join('');
}
