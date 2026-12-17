import type { Change, Track } from '../logic.js';
import { CALLED, whyOf } from '../mixer.js';
import type { Flipped, Mixer, Moved, Volume } from '../mixer.js';
import type { Tool } from '../server.js';
import { MAY_GO_ON, outOfSight } from '../tracklist.js';
import { decibels, nameOf, panned, quoted } from '../view.js';
import { listed } from './place-part.js';
import type { Rename, Renamed } from './rename.js';

interface One { track: number; name: string }
interface Asked { track?: number; name?: string; tracks?: One[]; all?: true; select?: true; volumeDb?: number; pan?: number; mute?: boolean; solo?: boolean; arm?: boolean; monitor?: boolean; newName?: string }

/** Says what Logic shows now. Throws if that isn't what was asked for. */
type Step = [what: string, set: () => Promise<string>];

/** `tell` gets what Logic has confirmed, as facts about the track. `linesOn`: what follows a line on it, or may do so, as far as we know. `rename`: only where a name can be given. */
export function setTrackTool(mixer: Mixer, tell: (track: Partial<Track> & { number: number }) => void = () => {}, linesOn: (track: number) => Pick<Track, 'moves' | 'mayMove'> = () => ({}), rename?: Rename): Tool {
  return {
    name: 'logic_set_track',
    description: `Set one track's volume, pan, mute or solo, ${rename ? 'select it, or give it another name' : 'or select it'}, several at once if you like. ${rename ? '' : 'It can\'t give a track another name yet. '}` + "Takes a few seconds for each. "
      + 'The person keeps their selection, unless you give select. '
      + "If the person moves the same fader, it stays where they put it. While Logic plays, a track whose automation is on Touch, Latch or Write takes the change down as automation; the answer says so.",
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      ...mixer.canArm && {
        tracks: {
          type: 'array', minItems: 1, maxItems: 300, description: 'Instead of track and name: several at once, for mute, solo, arm and monitor',
          items: { type: 'object', properties: { track: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 } }, required: ['track', 'name'], additionalProperties: false },
        },
        all: { enum: [true], description: 'Instead of track and name: every track, to switch mute, solo, arm or monitor off. What the person has switched on goes off, too, so ask them first. "No microphone is open any more" is all: true, monitor: false' },
      },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      select: { enum: [true], description: 'Makes it the one selected track, in place of the one the person had selected. Comes before the rest' },
      volumeDb: { type: 'number', minimum: -60, maximum: 6, description: '0 is where a new track stands. For silence use mute' },
      pan: { type: 'integer', minimum: -64, maximum: 63, description: '-64 is left, 0 the middle, 63 right' },
      mute: { type: 'boolean' },
      solo: { type: 'boolean', description: 'Silences all tracks that are not soloed, for the person too' },
      ...mixer.canArm && {
        arm: { type: 'boolean', description: 'Record enable: a take goes onto this track, too. Also while Logic plays' },
        monitor: { type: 'boolean', description: 'Input monitoring: what the microphone or keyboard sends is heard. Also while Logic plays. Many at once cost power' },
      },
      ...rename && { newName: { type: 'string', minLength: 1, maxLength: 100, description: 'What it is called from now on, "Melody". A name that the person has given stays, unless they want another' } },
    },
    required: mixer.canArm ? [] : ['track', 'name'],
    run: async ({ tracks, all, ...given }: Asked, cancelled) => {
      if (tracks && all) throw new Error('Say it in one way only: tracks, or all: true. Nothing was done.');
      if (tracks || all) return setMany(tracks, given, mixer, cancelled, tell);
      const { track, name } = given;
      if (track === undefined || name === undefined) throw new Error(`Which track? Give its number and its name${mixer.canArm ? ', or tracks for several, or all: true' : ''}. Nothing was done.`);
      const asked = { ...given, track, name };
      const which = `Track ${asked.track} ${quoted(asked.name, 60)}`;
      const newName = asked.newName?.trim();
      if (newName !== undefined && (!rename || !newName || /\p{Cc}/u.test(newName))) throw new Error(`${rename ? 'newName has to be one line with something in it' : "A track can't get another name from here yet"}. Nothing was done.`);
      if ((asked.arm ?? asked.monitor) !== undefined && !mixer.canArm) throw new Error("Record enable and input monitoring can't be switched in the open song from here yet. Nothing was done.");
      const steps = stepsFor({ ...asked, ...newName !== undefined && { newName } }, mixer, cancelled, (fact) => tell({ number: asked.track, ...fact }), rename);
      if (steps.length === 0) throw new Error(`Give at least one of ${listed(['select', 'volumeDb', 'pan', 'mute', 'solo', ...(mixer.canArm ? ['arm', 'monitor'] : []), ...(rename ? ['newName'] : [])])}. Nothing was done.`);
      const said: string[] = [];
      const audible = [asked.volumeDb, asked.pan, asked.mute, asked.solo].some((one) => one !== undefined);
      const written = () => (audible ? mixer.wrote([{ number: asked.track, name: newName ?? asked.name }]) : Promise.resolve(''));
      for (const [i, [, set]] of steps.entries()) {
        try {
          const says = await set();
          if (says) said.push(says);
        } catch (error) {
          const done = said.length ? `${which}: ${said.join(', ')}. ` : '';
          if (error instanceof Unsure) {
            const left = steps.slice(i + 1).map(([what]) => what);
            throw new Error([`${done}${error.message}`, left.length && `Not tried: ${left.join(', ')}.`, await written()].filter(Boolean).join(' '));
          }
          const left = steps.slice(i).map(([what]) => what).join(', ');
          throw new Error([`${done}${whyOf(error).replace(/\.?$/, '.')}`, done ? `Not set: ${left}.` : 'Nothing was done.', done && await written()].filter(Boolean).join(' '));
        }
      }
      const { moves = [], mayMove = [] } = linesOn(asked.track);
      const [back, perhaps] = [moves, mayMove].map((some) => some.filter((what) => (what === 'volume' && asked.volumeDb !== undefined) || (what === 'pan' && asked.pan !== undefined)).join(' and '));
      const heard = mixer.plays && audible ? ` ${[HEARD, await written()].filter(Boolean).join(' ')}` : '';
      return `${which}: ${said.join(', ')}.${heard}${back ? ` But ${goesBack(back)}` : ''}${perhaps ? ` ${mayGoBack(perhaps)}` : ''}`;
    },
  };
}

/** Nobody would hear the change, and look for the mistake somewhere else. */
const goesBack = (what: string) => `logic_automate has drawn a line for its ${what}: when the song plays, that counts, and not what was set now. `
  + "To change that, write those bars anew with logic_automate. To be rid of the line, the person can take its points out, in Logic's Mix menu or by hand on the track.";

const mayGoBack = (what: string) => `logic_automate has drawn a line for its ${what}. It may be gone by now, but if it is still there, it counts when the song plays, and not what was set now.`;

/** They are listening to it. */
const HEARD = 'Logic plays, so this could be heard at once.';

/** As many names as somebody still reads. The numbers of all are always there. */
const MOST_NAMES = 40;

/** The switches of several tracks, or of all: read once before, and once Logic shows them. `tracks`: undefined for all. */
async function setMany(tracks: One[] | undefined, { track, name, mute, solo, arm, monitor, ...others }: Asked, mixer: Mixer, cancelled: AbortSignal, tell: (track: Partial<Track> & { number: number }) => void): Promise<string> {
  const nothing = (why: string) => new Error(`${why}. Nothing was done.`);
  if (track !== undefined || name !== undefined) throw nothing('Say it in one way only: track with its name, or tracks, or all: true');
  if (Object.values(others).some((one) => one !== undefined)) throw nothing('For several tracks at once there are only mute, solo, arm and monitor. The rest takes one call for each track');
  const wanted = { mute, solo, armed: arm, monitor }, values = Object.values(wanted).filter((on) => on !== undefined);
  if (!values.length) throw nothing('Give at least one of mute, solo, arm and monitor');
  if (!tracks && values.includes(true)) throw nothing('all: true only switches off. To switch something on, say for which tracks: with all of them, every microphone could be open at once');
  const { all, why, unseen, list } = await mixer.setSwitches(tracks?.map((one) => ({ number: one.track, name: one.name })) ?? 'all', wanted, cancelled);
  for (const { number, what, after, how } of all) if (how === 'done') tell({ number, [what]: after });

  const said: string[] = [], trouble: string[] = [];
  let silent = false;
  for (const what of new Set(all.map((one) => one.what))) {
    const those = all.filter((one) => one.what === what), on = those[0]!.on ? 'on' : 'off', called = CALLED[what][0]!.toUpperCase() + CALLED[what].slice(1);
    const [done, already, untold, waiting, left] = (['done', 'already', 'untold', 'silent', 'left'] as const).map((how) => those.filter((one) => one.how === how)) as [Flipped[], Flipped[], Flipped[], Flipped[], Flipped[]];
    if (done.length) said.push(`${called} is ${on} now on ${named(done)}.`);
    if (already.length) said.push(`${done.length ? 'It' : called} was ${on} already on ${already.length === those.length ? (those.length > 1 ? `all ${those.length} tracks` : named(those)) : count(already)}.`);
    if (untold.length) said.push(`Logic doesn't show it for ${named(untold)}.`);
    if (waiting.length) trouble.push(`${called} was pressed once on ${named(waiting)}, and ${unseen === undefined ? `Logic doesn't show it as ${on}` : `what became of it can't be seen: ${unseen.replace(/\.$/, '')}`}.`);
    if (left.length) trouble.push(`${called} was not pressed on ${named(left)}: ${(why ?? 'something came between').replace(/\.$/, '')}.`);
    if (mixer.plays && (what === 'mute' || what === 'solo')) said.push(done.length ? HEARD : '', await mixer.wrote([...done, ...waiting]));
    silent ||= waiting.length > 0;
  }
  if (!tracks) { // or "every track" would be taken at its word
    const hidden = outOfSight(list), untouched = `Nothing was pressed there${monitor === false ? ', and a microphone may still be open' : ''}.`;
    if (hidden) trouble.push(`Logic's window doesn't show these tracks: ${hidden}. ${untouched} They may be hidden or in a closed stack.`);
    if (list.more) trouble.push(`${MAY_GO_ON}. ${untouched} Someone can scroll down.`);
  }
  if (!trouble.length) return said.filter(Boolean).join(' ');
  throw new Error([silent ? 'Unknown:' : 'Only in part:', ...trouble, ...said.filter(Boolean), 'The same call again looks first, and presses only what is still to be done.'].join(' '));
}

const count = (some: Flipped[]) => `${some.length} track${some.length === 1 ? '' : 's'}`;
const named = (some: Flipped[]) => `${count(some)}: ${some.map(({ number, name }, i) => (i < MOST_NAMES ? `${number} ${quoted(name, 60)}` : number)).join(', ')}`;

/** Something was sent, and it isn't, or may not be, as asked. */
class Unsure extends Error {}

/** A solo ends first and begins last: while one is on, the desk can't tell what is muted. */
function stepsFor({ track, name, select, volumeDb, pan, mute, solo, arm, monitor, newName }: Asked & One, mixer: Mixer, cancelled: AbortSignal, tell: (fact: Partial<Track>) => void, rename?: Rename): Step[] {
  const which = { number: track, name, cancelled };
  const steps: Step[] = [];
  /** Passes the change on, once Logic has confirmed it. */
  const told = <C extends Change<unknown>>(change: C, fact: Partial<Track>): C => {
    if (change.confirmed) tell(fact);
    return change;
  };
  const soloStep: Step = ['solo', async () => {
    const change = await mixer.setSolo(which, solo!);
    return switched(told(change, { solo: change.after }), 'solo', ['not soloed', 'soloed']);
  }];
  if (select || newName !== undefined) {
    steps.push(['select', async () => {
      const says = chosen(await mixer.select(which, select === true));
      return select ? says : ''; // only for the name, and the person gets their selection back
    }]);
  }
  if (solo === false) steps.push(soloStep);
  if (volumeDb !== undefined) {
    steps.push(['volume', async () => {
      const change = await mixer.setVolume(which, volumeDb);
      const { after, about } = change;
      return volume(told(change, { volumeDb: after ?? about, volumeAbout: after === undefined, volumeUnder: undefined, volumeOver: undefined }), volumeDb);
    }]);
  }
  if (pan !== undefined) {
    steps.push(['pan', async () => {
      const change = await mixer.setPan(which, pan);
      return turned(told(change, { pan: change.after }), pan);
    }]);
  }
  if (mute !== undefined) {
    steps.push(['mute', async () => {
      const change = await mixer.setMute(which, mute);
      return switched(told(change, { mute: change.after }), 'mute', ['not muted', 'muted']);
    }]);
  }
  if (arm !== undefined) {
    steps.push(['arm', async () => {
      const change = await mixer.setArmed(which, arm);
      return switched(told(change, { armed: change.after }), 'record enable', ['not armed', 'armed']);
    }]);
  }
  if (monitor !== undefined) {
    steps.push(['monitor', async () => {
      const change = await mixer.setMonitor(which, monitor);
      return switched(told(change, { monitor: change.after }), 'input monitoring', ['input monitoring off', 'input monitoring on']);
    }]);
  }
  if (solo === true) steps.push(soloStep);
  if (newName !== undefined) { // last, for until then the old name is the check
    steps.push(['name', async () => {
      if (newName === name) return 'called that already';
      const seen = await rename!(which, newName);
      if (seen.after === newName) tell({ name: newName });
      return called(seen, name, newName);
    }]);
  }
  return steps;
}

function chosen({ before, after, confirmed }: Change<Track>): string {
  if (confirmed) return before === after ? 'selected already' : 'selected';
  throw new Unsure(after
    ? `Track ${after.number} ${nameOf(after)} is the selected one now, not this one. Someone may have clicked it, or the desk's letters were misleading.`
    : "Unknown: select was pressed once, and the track list doesn't show which track is selected now. Look with logic_session before you try again.");
}

function called({ after, twin, why }: Renamed, before: string, wanted: string): string {
  if (after === wanted) return `called ${quoted(after, 100)} now${twin ? ', as another track is, too' : ''}`;
  if (after !== undefined && after !== before) throw new Unsure(`The track is called ${quoted(after, 100)} now, not ${quoted(wanted, 100)}. Someone may have named it at the same moment.`);
  throw new Unsure(`Unknown: the name ${quoted(wanted, 100)} was given once, and ${why}. It may still come. Look with logic_session before you try again.`);
}

function volume({ before, after, about, confirmed, why }: Volume, wanted: number): string {
  if (!confirmed) throw unknown('volume', about === undefined ? undefined : `about ${decibels(about)} dB`, why);
  if (after === undefined) {
    return `the fader is where ${decibels(wanted)} dB should be, but that is our own estimate: Logic hasn't written the volume${was(before)}`;
  }
  if (Math.abs(after - wanted) >= 0.15) throw new Unsure(`The volume went to ${decibels(after)} dB, not to ${decibels(wanted)}.${because(why)}`);
  return `volume ${decibels(after)} dB${was(before)}`;
}

function turned({ before, after, confirmed, why }: Moved<number>, wanted: number): string {
  if (!confirmed) throw unknown('pan', after === undefined ? undefined : panned(after), why);
  if (after !== wanted) throw new Unsure(`The pan went to ${panned(after!)}, not to ${panned(wanted)}.${because(why)}`);
  return `pan ${panned(wanted)}${before === wanted ? ' already' : ` (was ${panned(before!)})`}`;
}

function switched({ before, after, confirmed }: Change<boolean>, what: string, [off, on]: [string, string]): string {
  if (!confirmed) throw unknown(what, after === undefined ? undefined : after ? on : off);
  return `${after ? on : off}${before === after ? ' already' : ''}`;
}

const was = (before: number | undefined) => (before === undefined ? '' : ` (was about ${decibels(before)})`);
const because = (why: string | undefined) => (why === undefined ? '' : ` ${why}`);

function unknown(what: string, shows: string | undefined, why?: string): Unsure {
  return new Unsure(`Unknown: ${what} was sent to Logic, and it hasn't shown the result${shows === undefined ? '' : `. The desk shows ${shows}`}. `
    + `${why === undefined ? '' : `${why}. `}It may still happen, someone may have moved it, and if tracks were moved at that moment, another track may have changed instead. `
    + 'Look with logic_session, which shows mute and solo, or ask the person, before you try again.');
}
