import { ECHO_STEP, STRIPS } from '../mackie.js';
import type { MackieSurface } from '../mackie.js';
import type { Session, Track } from '../logic.js';
import type { Server, Tool } from '../server.js';
import type { Sound } from '../sounds.js';
import { allInView, numbersOf } from '../strips.js';
import { quoted } from '../view.js';
import type { Clock, MoreUi, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';

/** When to look what came of it, in ms, one after the other. A guess: a large sound may take longer. */
const LOOKS = [1000, 2000, 4000];
/** Logic writes "Selected" and the like over the names of the strips for 2 s (seen in Logic 13). So long we wait for them. */
const NAMES_MS = 3000;

type List = Awaited<ReturnType<UiWire['tracks']>>;
export type SoundWires = { clock: Clock; ui: UiWire & { more: MoreUi & Required<Pick<MoreUi, 'chooseSound'>> } };

/** `server` tells whether another of our tools can select a track. */
export function soundTool(
  { ui, clock }: SoundWires, sounds: () => Sound[], surface: Pick<MackieSurface, 'strip' | 'layout' | 'mode' | 'isLit'>,
  session: () => Session, server: Pick<Server, 'has'>, saw: Saw = () => {},
): Tool {
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));
  /** Where the faders stand, once the desk shows which is which. It is drawn a moment later than the list. */
  const faders = async (list: List, ours: number) => {
    const end = clock.now() + NAMES_MS;
    for (;;) {
      await pause(250);
      const known = fadersNow(surface, list);
      if (known.has(ours) || clock.now() >= end) return known;
    }
  };
  return {
    name: 'logic_sound',
    description: "Give the selected software instrument track one of Logic's own sounds. logic_find with among: \"sounds\" tells which there are. "
      + "It opens Logic's Browser and replaces the instrument and the effects on that track; the notes stay. "
      + 'Only while Logic is stopped, and only sounds that need no download. '
      + 'It says what the track is called afterwards, and whether faders moved. Nobody has listened: whether it fits, the person hears.',
    effect: 'edits',
    args: {
      sound: { type: 'string', minLength: 1, description: 'Its exact name, "Classic Pad"' },
      folder: { type: 'string', minLength: 1, description: 'Where it is, "Synthesizer > Pad". Needed if several have this name' },
      number: { type: 'integer', minimum: 1, description: "The track's number in Logic's list. It has to be the selected one" },
      name: { type: 'string', minLength: 1, description: 'Its name now, as a check: numbers change when tracks are moved' },
      addsTracks: { type: 'boolean', description: 'true if it is fine that the sound brings tracks of its own, as drum kits do' },
    },
    required: ['sound', 'number', 'name'],
    run: async (asked: { sound: string; folder?: string; number: number; name: string; addsTracks?: boolean }, cancelled) => {
      const sound = pick(sounds(), asked.sound, asked.folder), what = `${quoted(sound.name, 60)} (${where(sound)})`;
      if (sound.stack && !asked.addsTracks) {
        throw new Error(`${what} brings tracks of its own, folded into one, and the tracks below get new numbers. Nothing was done. If that is fine, ask again with addsTracks: true.`);
      }
      if (session().transport.state !== 'stopped') throw new Error('A new sound could interrupt what is playing. Stop first. Nothing was done.');
      const seen = await ui.front();
      const why = notNow(seen);
      if (why) throw new Error(`${why}. Nothing was done.`);
      const before = await ui.tracks(seen);
      if (!before.all) throw new Error("The track list couldn't be read to its end. Nothing was done.");
      saw(seen, before, false);
      const track = theOne(before.tracks, asked, server);
      if (same(track.name!, sound.name)) {
        throw new Error(`Track ${track.number} is called ${quoted(track.name!, 60)} already. Perhaps it has this sound, and if not, nobody could tell afterwards whether it came: the name is all we see. `
          + 'Nothing was done. If it sounds different, ask the person to give the track another name first.');
      }
      const levels = await faders(before, track.number);
      if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');

      const took = await ui.more.chooseSound(seen, sound, { number: track.number, name: track.name! });
      if (took === 'empty') {
        throw new Error("Logic's Browser shows no sounds on this Mac, so none can be chosen there. The track is as it was. "
          + 'The person can download a sound pack, which the Browser offers, or choose an instrument by hand in the Instrument slot of the channel strip.');
      }
      let missing = took === 'unknown' ? "Logic didn't answer" : `the track is still called ${quoted(track.name!, 60)}`;
      for (const wait of LOOKS) {
        await pause(wait);
        if (cancelled.aborted) { missing = 'the call was cut off before anyone looked'; break; }
        try {
          const now = await ui.front();
          const why = notNow(now);
          if (why) { missing = `${why}. Leave the answer to the person`; break; }
          if (!sameProject(now, seen)) { missing = 'another project is in front now'; break; }
          const after = await ui.tracks(now);
          const came = compare(before, after, track, sound);
          if (typeof came === 'string') { missing = came; continue; }
          saw(now, after, true);
          const since = await faders(after, track.number);
          return `Track ${track.number} has the sound ${what} now, and is called ${quoted(sound.name, 60)}. It was called ${quoted(track.name!, 60)}.${added(came)}${moved(levels, since, track.number, came.shift, before.tracks.length)} Nobody has listened.`;
        } catch (error) {
          missing = `the track list can't be read (${error instanceof Error ? error.message : String(error)})`;
        }
      }
      throw new Error(`Unknown: ${what} was chosen once, but ${missing}. It may be loaded all the same. Look at the track before you try again.`);
    },
  };
}

const where = ({ place }: Sound) => place.join(' > ') || 'in no folder';
const same = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase();

/** The one sound that is meant, if it needs nothing that isn't on this Mac. */
function pick(all: Sound[], name: string, folder?: string): Sound {
  const named = all.filter((sound) => same(sound.name, name));
  if (!named.length) throw new Error(`Logic brings no sound called ${quoted(name, 60)}. Nothing was done. logic_find with among: "sounds" tells which there are.`);
  const found = folder === undefined ? named : named.filter((sound) => same(where(sound), folder));
  if (found.length !== 1) {
    throw new Error(`${found.length ? 'Several sounds have this name' : `${quoted(name, 60)} isn't in ${quoted(folder!, 80)}`}. Nothing was done. It is in: ${named.map(where).join('; ')}. Say which with "folder".`);
  }
  if (!found[0]!.here) throw new Error(`${quoted(name, 60)} needs files that aren't on this Mac, or doesn't say what it needs. Logic might start a download, and that is for the person to decide. Nothing was done.`);
  return found[0]!;
}

function theOne(tracks: Track[], { number, name }: { number: number; name: string }, server: Pick<Server, 'has'>): Track {
  const track = tracks.find((one) => one.number === number), selected = tracks.filter((one) => one.selected);
  if (!track) throw new Error(`Logic shows no track ${number}. Nothing was done.`);
  if (track.name !== name) throw new Error(`Track ${number} is called ${quoted(track.name ?? '?', 60)}, not ${quoted(name, 60)}. Nothing was done.`);
  if (selected.length !== 1 || selected[0] !== track) {
    throw new Error(`A sound goes to the selected track, and ${selected.length ? `track ${selected.map((one) => one.number).join(', ')} is selected` : 'none is'}, not only track ${number}. `
      + `Nothing was done. ${server.has('logic_set_track') ? 'logic_set_track selects it, with select: true' : 'No tool here can select a track: ask the person to click on it'}.`);
  }
  return track;
}

/** `shift`: by how much the tracks below have moved down. `inside`: some may be there that nobody can see. */
interface Came { shift: number; fresh: Track[]; inside: boolean }

/**
 * What the list shows that wasn't there before, or why it proves nothing. It proves the sound only if our track has taken its
 * name, and nothing else is different than by tracks right below ours, where the sound may bring some.
 *
 * This is the one place that depends on what the real Logic shows after a sound was loaded, and nobody has seen that yet.
 * If a track that a person has named keeps its name, it will always say "Unknown", and needs another proof.
 */
function compare(before: List, after: List, track: Track, sound: Sound): Came | string {
  if (!after.all) return "the track list couldn't be read to its end";
  const { number } = track, names = (tracks: Track[]) => tracks.map((one) => `${one.number} ${one.name}`).join('\n');
  const above = (list: List) => list.tracks.filter((one) => one.number < number), below = (list: List) => list.tracks.filter((one) => one.number > number);
  const mine = after.tracks.find((one) => one.number === number), old = below(before), now = below(after);
  const tail = now.slice(now.length - old.length), shift = old.length && now.length >= old.length ? tail[0]!.number - old[0]!.number : now.length;
  if (names(above(before)) !== names(above(after)) || now.length < old.length || names(old.map((one) => ({ ...one, number: one.number + shift }))) !== names(tail)) {
    return 'other tracks have changed as well, so nobody can tell what came of it';
  }
  if (!mine?.selected || after.tracks.filter((one) => one.selected).length !== 1) return 'another track is selected now';
  if (shift && !sound.stack) return `${shift} tracks have come that this sound doesn't bring`;
  if (mine.name !== sound.name) return `the track is called ${quoted(mine.name ?? '?', 60)}`;
  return { shift, fresh: now.slice(0, now.length - old.length), inside: after.shut?.includes(number) ?? false };
}

function added({ shift, fresh, inside }: Came): string {
  if (!shift && !inside) return '';
  const names = fresh.length ? ` (${fresh.map((one) => `${one.number} ${quoted(one.name ?? '?', 40)}`).join(', ')})` : '';
  return ` It brought ${shift || 'some'} tracks of its own${names}${inside ? ', folded into this one, where nobody can see them' : ''}.${shift ? ` The tracks below have moved down by ${shift}.` : ''}`;
}

/** Where the faders of the tracks stand, as far as the desk can tell them apart. */
function fadersNow(surface: Pick<MackieSurface, 'strip' | 'layout' | 'mode' | 'isLit'>, list: List): Map<number, number> {
  if (surface.layout === undefined || surface.mode !== 'PN' || surface.isLit('flip') !== false) return new Map();
  const strips = Array.from({ length: STRIPS }, (_, i) => surface.strip(i));
  const known = numbersOf(strips, list.tracks, allInView(list)).map((number, i) => [number, strips[i]!.fader] as const);
  return new Map(known.filter((one): one is [number, number] => one[0] !== undefined && one[1] !== undefined));
}

/** `all`: how many tracks there were. The desk may show only some of them. */
function moved(before: Map<number, number>, after: Map<number, number>, ours: number, shift: number, all: number): string {
  const both = [...before].map(([number, was]) => ({ number: number + (number > ours ? shift : 0), was })).filter(({ number }) => after.has(number));
  if (!both.some(({ number }) => number === ours)) return " Whether its fader has moved can't be told from here.";
  const gone = both.filter(({ number, was }) => Math.abs(after.get(number)! - was) > ECHO_STEP).map(({ number }) => number);
  const rest = both.length < all ? ` ${all - both.length === 1 ? 'One other fader' : `${all - both.length} other faders`} can't be seen from here.` : '';
  if (gone.length) return ` The fader of track ${gone.join(' and ')} has moved with it: set it again if it matters.${rest}`;
  return (rest ? ' Its fader has not moved.' : ' No fader has moved.') + rest;
}
