import { isThere, letters, pathOf, saysSo, whatThere } from '../instruments.js';
import type { Chosen, Instrument, Setting } from '../instruments.js';
import { notAtRest } from '../logic.js';
import type { Session } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import { canReadKnobs, canTurnKnobs, needsWindow, opensWindows, says, withPlugIn } from '../plug-in.js';
import type { Halt } from '../plug-in.js';
import type { Tool } from '../server.js';
import { decibels, quoted } from '../view.js';
import type { Clock, Front, Send, SendSlot, SendsUi, UiWire } from '../wires.js';
import { notNow } from './add-track.js';
import { addEffect, canAddEffects, effectCalled, loadSetting, tooLoud } from './effect.js';
import type { Adding, InSlot } from './effect.js';
import { watch } from './sound.js';

/** So far from what was asked, in dB, a send may stand and still be right: its knob has steps. A guess. */
const NEAR = 0.5;
/** When to look once more, in ms, one after the other: the inspector may follow a moment after a track is selected [guess]. */
const LATE = [200, 300, 500];
const AGAIN = 'The same call again looks first, and goes on from there.';

type Sending = Adding & { sends: SendsUi };
export const canSend = (ui: UiWire | undefined): ui is Sending => !!ui?.sends && canAddEffects(ui);

interface Which { track: number; name: string; db: number }
type Asked = { to: string; tracks: Which[]; another?: true };
/** A room that we have made. It is silent until a track sends to it, so half of one harms nobody. */
interface Room { bus: string; /** All of it is there: the effect, its setting, and its Dry. */ ready?: true }

/** `settings`: which ones an effect has. */
export function sendTool({ ui, clock }: { ui: Sending; clock: Clock }, settings: (effect: Instrument) => Setting[], mixer: Pick<Mixer, 'select'>, session: () => Session): Tool {
  /** By song and effect. Forgotten when the server ends. */
  const rooms = new Map<string, Room>();

  /** Rejects, before anything is selected, if a track of the list is another one than was said. */
  async function allThere(tracks: Which[]): Promise<void> {
    const seen = await ui.front(), why = notNow(seen);
    if (why) throw new Error(why);
    const list = await ui.tracks(seen);
    for (const { track, name } of tracks) {
      const there = list.tracks.find(({ number }) => number === track);
      if (there && there.name !== name) throw new Error(`Track ${track} is ${quoted(there.name ?? '', 60)}, not ${quoted(name, 60)}`);
      if (!there && list.all && !list.more) throw new Error(`There is no track ${track} in Logic's list`);
    }
  }

  async function pick({ track, name }: Omit<Which, 'db'>, cancelled: AbortSignal): Promise<Front> {
    const { after, confirmed } = await mixer.select({ number: track, name, cancelled });
    if (!confirmed) throw new Error(`Track ${track} ${quoted(name, 60)} couldn't be selected${after ? `: track ${after.number} is` : ''}`);
    const now = await ui.front(), why = notNow(now);
    if (why) throw new Error(why);
    return now;
  }

  /** The sends of the track that has just been selected. Rejects if the inspector doesn't show it even a second later. */
  async function shown(now: Front, name: string): Promise<Send[]> {
    for (const wait of LATE) {
      try {
        return await ui.sends.look(now, name);
      } catch {
        await new Promise<void>((resolve) => clock.after(wait, resolve));
      }
    }
    return ui.sends.look(now, name);
  }

  /**
   * Selects the track, and reads its sends in the inspector. That may show another strip, although the track is the selected
   * one: the bus we have just furnished, or what the person has clicked in the Mixer. To select the same track again changes
   * nothing then, so this goes by way of the nearest other one.
   */
  async function open(one: Which, cancelled: AbortSignal): Promise<{ now: Front; sends: Send[] }> {
    const { track, name } = one, now = await pick(one, cancelled);
    try {
      return { now, sends: await shown(now, name) };
    } catch (error) {
      const { name: other } = await ui.strip.look(now);
      if (other === name) throw error;
      const [near] = (await ui.tracks(now)).tracks.flatMap(({ number, name: called }) => (number === track || called === undefined ? [] : [{ track: number, name: called }]))
        .sort((a, b) => Math.abs(a.track - track) - Math.abs(b.track - track));
      if (!near) throw new Error(`The inspector shows ${quoted(other, 60)}, although track ${track} ${quoted(name, 60)} is selected, and there is no other track to select in between. A click on the track in Logic may bring it back`);
      await pick(near, cancelled);
    }
    const back = await pick(one, cancelled);
    return { now: back, sends: await shown(back, name) };
  }

  /** The bus for this effect: that of the room we have made of it, or else the first that leads nowhere yet. */
  async function busFor({ track, name }: Which, { now, sends }: { now: Front; sends: Send[] }, { instrument, path = [] }: Omit<Chosen, 'nearest'>, another?: true): Promise<{ room: Room; made?: true }> {
    const key = [now.project ?? now.title, ...[...pathOf(instrument), ...path].map(letters)].join('\n'), known = rooms.get(key);
    const offered = await ui.sends.buses(now, name), leads = (bus: string) => offered.find((one) => one.bus === bus)?.to;
    if (known && !another && leads(known.bus) !== undefined) return { room: known };
    if (sends.length && !another) {
      const there = sends.map(({ bus }) => `${bus}${leads(bus) === undefined ? '' : ` (${quoted(leads(bus)!, 60)})`}`);
      throw new Error(`Track ${track} ${quoted(name, 60)} sends to ${there.join(' and ')} already. If that is the room, ask with to: ${quoted(sends[0]!.bus, 20)}. If it shall be in a second one, too, with another: true`);
    }
    const free = offered.find(({ bus, to }) => to === undefined && !sends.some((send) => send.bus === bus));
    if (!free) throw new Error('Every bus in the menu leads somewhere already. To use one of them, name it in `to`, like "Bus 1"');
    const room = { bus: free.bus };
    rooms.set(key, room);
    return { room, made: true };
  }

  /** The effect on the strip that the bus leads to, its setting, and nothing but the room out of it. What is there already stays. */
  async function furnish(now: Front, slot: SendSlot, { instrument, path }: Omit<Chosen, 'nearest'>, cancelled: AbortSignal): Promise<string> {
    const strip = await ui.sends.follow(now, slot), whose = `${slot.bus} (${quoted(strip.name, 60)})`;
    const seen = await ui.front(), why = notNow(seen), at = strip.effects.findIndex((one) => saysSo(one, instrument));
    if (why) throw new Error(why);
    if (at < 0 && strip.effects.length) throw new Error(`${whose} has ${strip.effects.map((one) => quoted(one, 40)).join(', ')} already, so somebody else uses it. With another: true, a bus that is free gets the room`);
    const put: InSlot = at < 0 ? await addEffect({ ui, clock }, { whose, seen, before: strip, cancelled, again: AGAIN }, instrument)
      : { now: seen, strip, at, label: strip.effects[at]!, said: `${whose} has ${quoted(instrument.name, 60)}.` };
    const how = path ? await loadSetting(ui, put, path, cancelled, AGAIN) : 'It is as Logic starts it.';
    const halt = () => notAtRest(session().transport), dry = await onlyTheRoom(ui, put, halt, cancelled), plays = halt();
    if (plays) throw new Error(`Only in part: ${put.said} ${how} Its Dry may not be turned down yet. ${plays}`); // so the room isn't ready, and the next call does it
    return `${put.said} ${how} ${dry}`;
  }

  const opens = opensWindows(ui);
  const sent = (bus: string, track: string) => watch({ ui, clock }, (now) => ui.sends.look(now, track), (sends) => `its strip shows ${sends.map((one) => one.bus).join(', ') || 'no sends'}, not ${bus}`);
  return {
    name: 'logic_send',
    description: 'Put one or more tracks into the same room, or the same echo: each sends some of its sound to a bus of the song, and the bus has the effect. The more a track sends, the further back it stands in that room. For an effect on one track alone, take logic_effect. '
      + 'With an effect in `to`, a free bus gets it. The same call again, or `to` with its bus, finds it again: so you can add tracks, or change how much one sends. '
      + 'To see which effects there are, ask for `to: "reverb"`. The tracks keep their sound and volume. No tool here takes a send out again: the person can, with No Send in its menu. '
      + (opens ? '' : `${needsWindow("Choosing one of the effect's settings, or turning its Dry down,")}. Until the person has turned Dry down there, the tracks get louder, too. `)
      + 'The person\'s selected track is selected again afterwards. Only while Logic is stopped. Nobody has listened: whether it is too much or too little, the person hears.',
    effect: 'edits',
    args: {
      to: { type: 'string', maxLength: 200, description: `The room: an effect, ${opens ? 'best with one of its settings, "ChromaVerb > Ambiences > Small Ambience"' : '"ChromaVerb"'}. Or the bus of one that is there, "Bus 1"` },
      tracks: {
        type: 'array', minItems: 1, maxItems: 24, description: 'The tracks that go into it, all in one call',
        items: {
          type: 'object', required: ['track', 'name', 'db'], additionalProperties: false,
          properties: {
            track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
            name: { type: 'string', minLength: 1, description: 'Its name, as a check' },
            db: { type: 'number', minimum: -60, maximum: 6, description: 'How much of it goes there: 0 is all of it, -60 next to nothing' },
          },
        },
      },
      another: { enum: [true], description: 'Only if there is such a room already, or the track sends somewhere else, and it shall be a new one all the same' },
    },
    required: ['to', 'tracks'],
    run: async ({ to, tracks, another }: Asked, cancelled) => {
      const number = /^bus\s*(\d+)$/i.exec(to.trim())?.[1], meant = number === undefined ? effectCalled(to, settings) : undefined;
      const no = (why: string): never => { throw new Error(`${why.replace(/\.?$/, '.')} Nothing was sent.`); };
      const orBus = 'Or name the bus of a room that is there, "Bus 1".';
      if (typeof meant === 'string') return no(`${meant} ${orBus}`);
      if (meant && isThere(meant)) return `${whatThere(meant, canReadKnobs(ui))} ${orBus} Nothing was sent.`;
      if (meant && tooLoud(meant.instrument)) no(tooLoud(meant.instrument)!);
      if (meant?.path && !opens) no(`${needsWindow(`Choosing the setting ${quoted(meant.path.at(-1)!, 60)}`)}. ${quoted(meant.instrument.name, 60)} alone goes without it, as Logic starts it`);
      if (another && !meant) no('For a new room, `to` has to be an effect');
      const twice = tracks.find(({ track }, i) => tracks.findIndex((one) => one.track === track) < i);
      if (twice) no(`Track ${twice.track} is in the list twice`);
      if (session().transport.state !== 'stopped') no('A new send could interrupt what is playing. Stop it with logic_transport first');
      await allThere(tracks).catch((error: unknown) => no(whyOf(error)));

      let room: Room | undefined = number === undefined ? undefined : { bus: `Bus ${Number(number)}`, ready: true };
      let made: true | undefined, about = ''; // whether this call has made the room, and what it has put there
      const said: string[] = [];
      /** What has happened to the track that we are at, once something may have. */
      let begun = '';

      /** Puts one track into the room, and says how it stands. For the first one the room is found or made. */
      const enter = async (one: Which): Promise<string> => {
        const track = `track ${one.track} ${quoted(one.name, 60)}`;
        let { now, sends } = await open(one, cancelled);
        if (cancelled.aborted) throw new Error('Cancelled');
        if (!room) ({ room, made } = await busFor(one, { now, sends }, meant!, another));
        const { bus } = room, place = () => sends.findIndex((send) => send.bus === bus);
        if (place() < 0) {
          if (number !== undefined && !said.length) await mustLead(ui.sends, now, one.name, bus);
          await ui.sends.add(now, { track: one.name, sends: sends.map((send) => send.bus) }, bus);
          begun = `Unknown: ${bus} was chosen once in the send slot of ${track}.`;
          const came = await sent(bus, one.name)((all) => all.some((send) => send.bus === bus), now, cancelled);
          if (typeof came === 'string') throw new Error(`But ${came}. It may still come`);
          ({ now, strip: sends } = came);
          begun = `${big(track)} has a send to ${bus} now, but nothing goes there yet.`;
        }
        if (!room.ready) {
          begun ||= `${big(track)} sends to ${bus}, as before.`;
          about = `${made ? 'New: ' : `${bus} was there already. `}${await furnish(now, { track: one.name, at: place(), bus }, meant!, cancelled)}`;
          room.ready = true;
          ({ now, sends } = await open(one, cancelled));
          if (place() < 0) throw new Error(`Its send to ${bus} is gone`);
        }
        if (cancelled.aborted) throw new Error('Cancelled');
        const was = sends[place()]!.db, level = said.length ? `${track} ${decibels(one.db)} dB` : `${big(track)} sends ${decibels(one.db)} dB to ${bus}`;
        if (typeof was === 'number' && Math.abs(was - one.db) < 0.05) return `${level}, as before`;
        const { db } = await ui.sends.turn(now, { track: one.name, at: place(), bus }, one.db);
        begun = `${big(track)} has a send to ${bus}.`;
        if (db === undefined) throw new Error('Unknown: it was turned once, and nobody could read how much goes there now');
        if (db === null || Math.abs(db - one.db) > NEAR) throw new Error(`It was turned, but ${db === null ? 'nothing goes there' : `it stands at ${decibels(db)} dB`}, not ${decibels(one.db)} dB`);
        return `${level}${typeof was === 'number' ? ` (was ${decibels(was)} dB)` : ''}`;
      };

      /** The room, and every track that is in it as asked, with its level. */
      const answer = () => [about, `${said.join(', ')}.`, !about && `${room!.bus} was there already.`].filter(Boolean).join(' ');

      for (const [i, one] of tracks.entries()) {
        begun = '';
        try {
          said.push(await enter(one));
        } catch (error) {
          const why = whyOf(error).replace(/\.?$/, '.');
          if (!said.length && !begun) return no(why);
          const left = tracks.slice(i).map(({ track, name }) => `${track} ${quoted(name, 60)}`).join(', ');
          throw new Error([said.length && `Only in part: ${answer()}`, begun, why, `Not as asked: ${left}.`, !why.includes(AGAIN) && AGAIN].filter(Boolean).join(' '));
        }
      }
      return `${answer()} Nobody has listened.`;
    },
  };
}

const big = (text: string) => text.replace(/^./, (letter) => letter.toUpperCase());

/** A send to a bus that leads nowhere is lost sound, and Logic would make an empty strip for it. */
async function mustLead(sends: SendsUi, now: Front, track: string, bus: string): Promise<void> {
  const offered = await sends.buses(now, track);
  if (offered.some((one) => one.bus === bus && one.to !== undefined)) return;
  const there = offered.flatMap((one) => (one.to === undefined ? [] : [`${one.bus} (${quoted(one.to, 60)})`]));
  throw new Error(`${bus} leads nowhere. ${there.length ? `These do: ${there.join(', ')}. ` : ''}For a new room, name an effect in \`to\``);
}

/** The tracks are heard already. If their dry sound came out of the room once more, they would only get louder. It never rejects, for the room is there all the same. */
async function onlyTheRoom(ui: Sending, { strip, at, label }: InSlot, halt: Halt, cancelled: AbortSignal): Promise<string> {
  const unsure = (why: string) => `Whether the dry sound comes out of it, too, isn't known (${why.replace(/\.$/, '')}). If so, the tracks get louder, and the person can turn Dry down in its window.`;
  if (!canTurnKnobs(ui)) return unsure(opensWindows(ui) ? "its knobs can't be reached from here yet" : "that is in the effect's window, which stays shut");
  try {
    const seen = await ui.front(), asks = notNow(seen);
    if (asks) return unsure(asks);
    return await withPlugIn(ui, seen, { track: strip.name, holds: label, effect: at }, halt, async ({ knobs, turn }) => {
      const dry = knobs.filter(({ name }) => /^dry(?: level| signal)?$/i.test(name.trim()));
      if (dry.length !== 1) return unsure(`it has ${dry.length ? 'several knobs' : 'no knob'} called Dry`);
      const { done, after } = await turn(dry[0]!, '0 % of its range', cancelled);
      return done && after && after.value === after.low ? `Its Dry is at ${says(after)}, so only the room comes out.` : unsure(`its Dry ${after ? `is at ${says(after)}` : 'was turned, and nobody could read it'}`);
    });
  } catch (error) {
    return unsure(whyOf(error));
  }
}
