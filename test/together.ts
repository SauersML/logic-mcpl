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

/** An agent and a person at the same simulated Logic. The agent has only what a client has. */
export async function together(client: 'mcp' | 'mcpl', options: SimOptions = { tracks: ['Drums', 'Bass'], tempo: 120 }, bounces?: NonNullable<Parameters<typeof serve>[2]>['bounces'], prepare?: (logic: SimLogic) => void, listen?: NonNullable<Parameters<typeof serve>[2]>['listen']) {
  const logic = new SimLogic(options);
  prepare?.(logic);
  const up = new PassThrough();
  const down = new PassThrough();
  logic.imports.folder = '/Music/Logic';
  /** Logic's own folder for songs, with ours in it. */
  const keep = async (title: string, bytes: Uint8Array) => {
    const path = `/Music/Logic/logic-mcpl parts/${title}.mid`;
    logic.imports.put(path, bytes);
    return path;
  };
  /** MIDI files of the person's. */
  const files = new Map<string, Uint8Array>();
  const read = async (path: string) => files.get(path) ?? Promise.reject(new Error('there is no such file'));
  const served = serve(McplConnection.fromStreams(up, down), logic.wires, { bounces, listen, songs: { folder: '/Music/Logic', shelf: logic.songs }, parts: { keep, read } });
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
  const raw = (name: string, args: object = {}) => logic.clock.finish(host.sendRequest('tools/call', { name, arguments: args }), 600_000) as Promise<{ content: { type: string; text?: string; data?: string }[] }>;
  return {
    logic, files,
    /** What the agent was told as it arrived. */
    told: hello.instructions,
    hangUp: async () => { up.end(); await served; },
    /** What was pushed since the last time this was asked. */
    heard: () => events.splice(0).map(({ tags, payload }) => [tags, payload.content.map((block) => 'text' in block && block.text).join()]),
    /** The names of the tools an agent is offered. */
    offered: async (): Promise<string[]> => (await host.sendRequest('tools/list', {}) as { tools: { name: string }[] }).tools.map(({ name }) => name),
    ask: async (name: string, args: object = {}): Promise<string> => (await raw(name, args)).content[0]!.text!,
    /** The whole answer, with pictures. */
    raw,
  };
}
