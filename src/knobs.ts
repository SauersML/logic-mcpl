/** What the knobs of Logic's own plug-ins are called. Apple's files say it for their windows; Audio Units of others aren't in there. */
export interface Knob {
  /** The part of the window it is in, "Filter". */
  section: string;
  /** A smaller part of that, if it has a name. */
  group?: string;
  /** In full, "Cutoff". Several may have the same name, even in one section: then only the id tells them apart. */
  name: string;
  /** Logic's number for it. Whether a control surface shows them in this order is a [guess]. */
  id: number;
  /** What the window draws: "knob", "menu", "toggle", "vSlider" and the like. */
  kind?: string;
}

/**
 * The knobs in such a file, in its order, which is that of the window. It has
 * sections, groups in them, and knobs in lists within lists. What has no name,
 * or is marked as hidden, is left out.
 */
export function knobsIn(file: unknown): Knob[] {
  const knobs = new Map<string, Knob>();
  const walk = (part: unknown, section: string, group: string): void => {
    if (Array.isArray(part)) return part.forEach((one) => walk(one, section, group));
    if (typeof part !== 'object' || part === null) return;
    const { sectionName, groupName, name, parameterID: id, preferredControlType: kind, ...more } = part as Record<string, unknown>;
    if (typeof id === 'number') {
      if (typeof name !== 'string' || !name.trim() || /hide/.test(String(kind))) return;
      const knob: Knob = { section, ...group && { group }, name: name.trim(), id, ...typeof kind === 'string' && { kind } };
      const known = [section, group, knob.name, id].join('\n'); // a window that changes its look lists the same knob for each
      if (!knobs.has(known)) knobs.set(known, knob);
      return;
    }
    const [inSection, inGroup] = typeof sectionName === 'string' ? [sectionName.trim(), ''] : [section, typeof groupName === 'string' ? groupName.trim() : group];
    Object.values(more).forEach((one) => walk(one, inSection, inGroup));
  };
  walk(file, '', '');
  return [...knobs.values()];
}
