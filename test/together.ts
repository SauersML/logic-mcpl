import { PassThrough } from 'node:stream';
import { McplConnection } from '@animalabs/mcpl-core';
import type { PushEventParams } from '@animalabs/mcpl-core';
import { serve } from '../src/app.js';
import type { Disk } from '../src/bounce.js';
import { SimLogic } from '../src/sim/logic.js';
import type { SimOptions } from '../src/sim/logic.js';
import type { Sound } from '../src/sound.js';

/** The disk that gets what this Logic bounces. `sound` is what every file there is like, and `old` was there before. */
export const diskOf = (logic: () => SimLogic | undefined, sound: Sound, old: string[] = []): Disk => ({
  list: async () => [...old, ...(logic()?.bounce.made ?? []).filter(({ where }) => where === 'Bounces').map(({ name, settings }) => `${name}.${settings['File Type:'] === 'WAVE' ? 'wav' : 'aif'}`)],
  look: async () => {
    const { bounce, clock } = logic()!;
    const { at } = bounce.made.at(-1)!;
    const written = Math.min(clock.now() - at, bounce.takesMs);
    return { size: written, changed: at + written };
  },
  measure: async () => sound,
});

type Served = NonNullable<Parameters<typeof serve>[2]>;

/** An agent and a person at the same simulated Logic. The agent has only what a client has. */
export async function together(client: 'mcp' | 'mcpl', options: SimOptions = { tracks: ['Drums', 'Bass'], tempo: 120 }, bounces?: Served['bounces'], prepare?: (logic: SimLogic) => void, more: Served = {}) {
  const logic = new SimLogic(options);
  logic.imports.folder = '/Music/Logic';
  prepare?.(logic);
  const up = new PassThrough();
  const down = new PassThrough();
  /** MIDI files of the person's. */
  const files = new Map<string, Uint8Array>();
  const read = async (path: string) => files.get(path) ?? Promise.reject(new Error('there is no such file'));
  const served = serve(McplConnection.fromStreams(up, down), logic.wires, { bounces, songs: { folder: '/Music/Logic', shelf: logic.songs }, parts: { keep: logic.imports.keep, near: logic.imports.near, read }, pluginWindows: true, ...more }); // windows-shut.test.ts has what happens without them
  const host = McplConnection.fromStreams(down, up);
  const events: PushEventParams[] = [];
  host.on('request', (request) => {
    events.push(request.params as PushEventParams);
    host.sendResponse(request.id, { accepted: true });
  });
  const hello = await host.sendRequest('initialize', {
    protocolVersion: '2024-11-05',
    clientInfo: { name: 'test', version: '0' },
    capabilities: client === 'mcpl' ? { experimental: { mcpl: { version: '0.5', pushEvents: true } } } : {},
  }) as { instructions?: string };
  if (client === 'mcpl') await host.sendRequest('featureSets/update', { effectiveCapabilities: ['tools', 'pushEvents'] });
  await logic.clock.pass(1000);
  const raw = (name: string, args: object = {}) => logic.clock.finish(host.sendRequest('tools/call', { name, arguments: args }), 600_000) as Promise<{ content: { type: string; text?: string; data?: string }[]; isError?: boolean }>;
  /** Asks, and takes it back once `when` has come, as a host does whose person presses Esc. Nobody hears the answer then. */
  const giveUp = async (name: string, args: object, when: Promise<void>): Promise<void> => {
    let id: unknown;
    const see = (lines: Buffer) => { id ??= (JSON.parse(String(lines)) as { id: unknown }).id; };
    up.on('data', see);
    host.sendRequest('tools/call', { name, arguments: args }).catch(() => {}); // it may never be answered
    await logic.clock.finish(when, 600_000);
    up.off('data', see);
    host.sendNotification('notifications/cancelled', { requestId: id });
    await logic.clock.pass(20_000);
  };
  return {
    logic, files, giveUp,
    /** What the agent was told as it arrived. */
    told: hello.instructions,
    hangUp: async () => { up.end(); await served; },
    /** What was pushed since the last time this was asked. */
    heard: () => events.splice(0).map(({ tags, payload }) => [tags, payload.content.map((block) => 'text' in block && block.text).join()]),
    /** The names of the tools an agent is offered. */
    offered: async (): Promise<string[]> => (await host.sendRequest('tools/list', {}) as { tools: { name: string }[] }).tools.map(({ name }) => name),
    /** What an agent reads about one of them before it calls it. */
    about: async (tool: string): Promise<string> => (await host.sendRequest('tools/list', {}) as { tools: { name: string; description: string }[] }).tools.find(({ name }) => name === tool)!.description,
    /** Without the sentence about the clipboard, which comes at the end of every answer after a Cut. test/gap.test.ts looks at that. */
    ask: async (name: string, args: object = {}): Promise<string> => (await raw(name, args)).content[0]!.text!.replace(/[ \n]If the person had copied something in Logic, they have to copy it again\./, ''),
    /** The whole answer, with pictures. */
    raw,
  };
}
