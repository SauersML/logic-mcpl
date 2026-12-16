import type { Change, Track } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer, Moved, Volume } from '../mixer.js';
import type { Tool } from '../server.js';
import { decibels, nameOf, panned, quoted } from '../view.js';

interface Asked { track: number; name: string; select?: true; volumeDb?: number; pan?: number; mute?: boolean; solo?: boolean }

/** Says what Logic shows now. Throws if that isn't what was asked for. */
type Step = [what: string, set: () => Promise<string>];

/** `tell` gets what Logic has confirmed, as facts about the track. `moves`: what follows a line on it, as far as we know. */
export function setTrackTool(mixer: Mixer, tell: (track: Partial<Track> & { number: number }) => void = () => {}, moves: (track: number) => Track['moves'] = () => []): Tool {
  return {
    name: 'logic_set_track',
    description: "Set one track's volume, pan, mute or solo, or select it, several at once if you like. Takes a few seconds for each. "
      + 'Only while Logic is stopped. In projects with more than eight tracks it works for the selected track and some around it, so select it first. '
      + "If the person moves the same fader, it stays where they put it. The volume isn't written to the track's automation.",
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      select: { enum: [true], description: 'Makes it the one selected track, in place of the one the person had selected. Comes before the rest' },
      volumeDb: { type: 'number', minimum: -60, maximum: 6, description: '0 is where a new track stands. For silence use mute' },
      pan: { type: 'integer', minimum: -64, maximum: 63, description: '-64 is left, 0 the middle, 63 right' },
      mute: { type: 'boolean' },
      solo: { type: 'boolean', description: 'Silences all tracks that are not soloed, for the person too' },
    },
    required: ['track', 'name'],
    run: async (asked: Asked, cancelled) => {
      const which = `Track ${asked.track} ${quoted(asked.name, 60)}`;
      const steps = stepsFor(asked, mixer, cancelled, (fact) => tell({ number: asked.track, ...fact }));
      if (steps.length === 0) throw new Error('Give at least one of select, volumeDb, pan, mute and solo. Nothing was done.');
      const said: string[] = [];
      for (const [i, [, set]] of steps.entries()) {
        try {
          said.push(await set());
        } catch (error) {
          const done = said.length ? `${which}: ${said.join(', ')}. ` : '';
          if (error instanceof Unsure) {
            const left = steps.slice(i + 1).map(([what]) => what);
            throw new Error(`${done}${error.message}${left.length ? ` Not tried: ${left.join(', ')}.` : ''}`);
          }
          const left = steps.slice(i).map(([what]) => what).join(', ');
          throw new Error(`${done}${whyOf(error).replace(/\.?$/, '.')} ${done ? `Not set: ${left}.` : 'Nothing was done.'}`);
        }
      }
      const back = (moves(asked.track) ?? []).filter((what) => (what === 'volume' && asked.volumeDb !== undefined) || (what === 'pan' && asked.pan !== undefined));
      return `${which}: ${said.join(', ')}.${back.length ? ` But ${goesBack(back.join(' and '))}` : ''}`;
    },
  };
}

/** Nobody would hear the change, and look for the mistake somewhere else. */
const goesBack = (what: string) => `logic_automate has drawn a line for its ${what}: when the song plays, that counts, and not what was set now. `
  + "Old points can't be taken out from here yet. The person can, in Logic's Mix menu, or by hand on the track.";

/** Something was sent, and it isn't, or may not be, as asked. */
class Unsure extends Error {}

/** A solo ends first and begins last: while one is on, the desk can't tell what is muted. */
function stepsFor({ track, name, select, volumeDb, pan, mute, solo }: Asked, mixer: Mixer, cancelled: AbortSignal, tell: (fact: Partial<Track>) => void): Step[] {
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
  if (select) steps.push(['select', async () => chosen(await mixer.select(which))]);
  if (solo === false) steps.push(soloStep);
  if (volumeDb !== undefined) {
    steps.push(['volume', async () => {
      const change = await mixer.setVolume(which, volumeDb);
      const { after, about } = change;
      return volume(told(change, { volumeDb: after ?? about, volumeAbout: after === undefined }), volumeDb);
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
  if (solo === true) steps.push(soloStep);
  return steps;
}

function chosen({ before, after, confirmed }: Change<Track>): string {
  if (confirmed) return before === after ? 'selected already' : 'selected';
  throw new Unsure(after
    ? `Track ${after.number} ${nameOf(after)} is the selected one now, not this one. Someone may have clicked it, or the desk's letters were misleading.`
    : "Unknown: select was pressed once, and the track list doesn't show which track is selected now. Look with logic_session before you try again.");
}

function volume({ before, after, about, confirmed, why }: Volume, wanted: number): string {
  if (!confirmed) throw unknown('volume', about === undefined ? undefined : `about ${decibels(about)} dB`);
  if (after === undefined) {
    return `the fader is where ${decibels(wanted)} dB should be, but that is our own estimate: Logic hasn't written the volume${was(before)}`;
  }
  if (Math.abs(after - wanted) >= 0.15) throw new Unsure(`The volume went to ${decibels(after)} dB, not to ${decibels(wanted)}.${because(why)}`);
  return `volume ${decibels(after)} dB${was(before)}`;
}

function turned({ before, after, confirmed, why }: Moved<number>, wanted: number): string {
  if (!confirmed) throw unknown('pan', after === undefined ? undefined : panned(after));
  if (after !== wanted) throw new Unsure(`The pan went to ${panned(after!)}, not to ${panned(wanted)}.${because(why)}`);
  return `pan ${panned(wanted)}${before === wanted ? ' already' : ` (was ${panned(before!)})`}`;
}

function switched({ before, after, confirmed }: Change<boolean>, what: string, [off, on]: [string, string]): string {
  if (!confirmed) throw unknown(what, after === undefined ? undefined : after ? on : off);
  return `${after ? on : off}${before === after ? ' already' : ''}`;
}

const was = (before: number | undefined) => (before === undefined ? '' : ` (was about ${decibels(before)})`);
const because = (why: string | undefined) => (why === undefined ? '' : ` ${why}`);

function unknown(what: string, shows: string | undefined): Unsure {
  return new Unsure(`Unknown: ${what} was sent to Logic, and it hasn't shown the result${shows === undefined ? '' : `. The desk shows ${shows}`}. `
    + 'It may still happen, someone may have moved it, and if tracks were moved at that moment, another track may have changed instead. '
    + 'Look with logic_session, which shows mute and solo, or ask the person, before you try again.');
}
