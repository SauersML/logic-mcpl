/** A name for a track, given on the way: what else the tool has done stays done, whatever becomes of the name. */
import { quoted } from '../view.js';
import type { Rename } from './rename.js';

export interface Named {
  /** What the track is called now, as far as anybody could see. */
  called: string;
  /** What there is to tell: why that isn't the name it was to get, or that another track has it, too. */
  says?: string;
}

/** A track's name is one line with something in it. Undefined if this can't be one. */
export function asName(text: string): string | undefined {
  const name = text.trim();
  return name && name.length <= 100 && !/\p{Cc}/u.test(name) ? name : undefined;
}

/** Never throws. The track has to be the selected one, as a new one is. */
export async function nameIt(rename: Rename | undefined, { number, name, cancelled }: { number: number; name: string; cancelled?: AbortSignal }, wanted: string | undefined): Promise<Named> {
  if (wanted === undefined || wanted === name) return { called: name };
  const still = (why: string) => ({ called: name, says: `The track itself is still called ${quoted(name, 60)}: ${why}.` });
  if (!rename) return still('nothing here can rename it yet');
  try {
    const { after, twin, why } = await rename({ number, name, cancelled }, wanted);
    if (after === wanted) return { called: wanted, ...twin && { says: 'Another track has the same name.' } };
    return { called: after ?? name, says: `Unknown: the track was given the name ${quoted(wanted, 60)} once, and ${why}. It may still come.` };
  } catch (error) {
    return still((error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed|changed))?\.?$/, ''));
  }
}
