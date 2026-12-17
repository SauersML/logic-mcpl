/**
 * The server: MCP for any client, and pushed events for MCPL hosts that allow
 * them. It knows nothing about Logic; tools and events are handed to it.
 */
import { randomUUID } from 'node:crypto';
import {
  ConnectionClosedError, RpcError, capabilityGranted, emptyGrantState, featureSetSelected, grantFromUpdate, method,
  textContent,
} from '@animalabs/mcpl-core';
import type {
  ContentBlock, FeatureSetDeclaration, FeatureSetsUpdateParams, FeatureSetsUpdateResult, JsonRpcId, JsonRpcRequest,
  McplConnection, PushEventParams, PushEventResult,
} from '@animalabs/mcpl-core';
import { validateJson } from '@animalabs/mcpl-core/toolsets';
import type { JsonSchema } from '@animalabs/mcpl-core/toolsets';
import { Call, doing, inCall, thisCall } from './doing.js';
import type { SameSong } from './same-song.js';
import { ontology } from './tags.js';
import type { LogicTag } from './tags.js';
import type { Clock } from './wires.js';

/** After more than 30 seconds of silence people have pressed a second time [seen]. */
const SIGN_MS = 20_000;

export type Answer = string | ContentBlock[];

export interface Tool {
  name: string;
  description: string;
  /** Reads may overlap. Edits run one after another. */
  effect: 'reads' | 'edits';
  /** For a tool that edits: the calls that never wait for other edits, such as "stop". */
  duringTake?(args: any): boolean;
  /** For an edit that needs the playhead: playback stands still for it, and then goes on from the beat it was in. In a take it can't be done: Logic has only one playhead. */
  still?: true;
  /**
   * For an edit that makes sense with no song open, too. Logic's surface is
   * dark then, so it can't say that no take is running, and every other edit
   * is refused. This one has to find that out itself, before anything else.
   */
  checksItself?: true;
  /** For an edit that isn't for the song in front: it "opens" another one, or its arguments say which "file" it is for. */
  song?: 'opens' | 'file';
  /** For an edit that takes minutes: what to tell edits that arrive meanwhile ("Logic is bouncing"), instead of making them wait. */
  busy?: string;
  /** A JSON Schema for each argument. Any other argument is refused. */
  args?: Record<string, JsonSchema>;
  required?: string[];
  /**
   * Gets arguments that fit `args`. Throw to report a failure: the agent sees
   * the message. Once `cancelled` is aborted, send Logic nothing more, except
   * to let go of what is held.
   */
  run(args: any, cancelled: AbortSignal): Answer | Promise<Answer>;
}

export interface LogicEvent {
  text: string;
  tags: LogicTag[];
  at?: Date;
}

const EVENTS = 'logic.events';
const featureSets: Record<string, FeatureSetDeclaration> = {
  [EVENTS]: { description: 'What happens in the Logic session', uses: ['pushEvents'], tagOntology: ontology },
};

export class Server {
  private readonly tools = new Map<string, Tool>();
  private conn?: McplConnection;
  private grant = emptyGrantState();
  /** Settles when every edit so far has ended. */
  private edits: Promise<unknown> = Promise.resolve();
  private editing = 0;
  /** What Logic is doing for minutes, from when it is asked for until it ends. */
  private busy?: string;
  /** The edit under way. */
  private running?: Call;
  /** The requests not yet answered, so that they can be cancelled. */
  private readonly open = new Map<JsonRpcId, AbortController>();

  constructor(private readonly about: {
    version: string;
    /** What an agent reads first. It is told which tools are offered. */
    instructions?(has: (tool: string, arg?: string) => boolean): string;
    /**
     * Asked as each edit starts: why nothing may be edited now ("A take is
     * running"). Not knowing whether Logic records is a reason too.
     */
    whyNoEdits(): string | undefined;
    /** Waits until nobody is in the middle of something in Logic. Rejects if that doesn't come. */
    gap?(cancelled: AbortSignal): Promise<void>;
    /** Right before an edit does anything. `still`: it needs the playhead. Rejects if it can't have that now. */
    begins?(still: boolean): Promise<void>;
    /**
     * Asked once a tool is done, however it went: what else there is to say in
     * its answer. Not asked after a tool that ran beside an edit.
     */
    afterwards?(): Promise<string | undefined>;
    /** The same after each edit, before the next one begins: gives the person back what the tool has borrowed. */
    givesBack?(): Promise<string | undefined>;
    /** Asked as each edit starts, and told how it ended: whether the song in front is still the one that the agent means. */
    sameSong?: Pick<SameSong, 'begins' | 'ends'>;
    log?(line: string): void;
    /** With it, whoever waits for a long call can hear what it is at. */
    clock?: Clock;
  }) {}

  /** What the edit under way is at. Undefined if there is none. */
  get atWork(): string | undefined {
    return this.running?.says();
  }

  /** Whether Logic does something for minutes that was asked for here. */
  get isBusy(): boolean {
    return this.busy !== undefined;
  }

  add(...tools: Tool[]): this {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) throw new Error(`There are two tools named ${tool.name}`);
      this.tools.set(tool.name, tool);
    }
    return this;
  }

  /** With `arg`: whether it takes that argument, too. Some are only there where Logic can be told. */
  has(tool: string, arg?: string): boolean {
    const found = this.tools.get(tool);
    return found !== undefined && (arg === undefined || arg in (found.args ?? {}));
  }

  /** What is wrong with these arguments, if anything is. */
  wrong(name: string, args: object): string | null | undefined {
    const tool = this.tools.get(name);
    return tool ? validateJson(schemaOf(tool), args) : `There is no ${name} here`;
  }

  /** For a tool that is made of others: runs one of them within its own turn, on the terms that hold for everybody. */
  async within(name: string, args: object, cancelled: AbortSignal): Promise<Answer> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`There is no ${name} here. Nothing was done.`);
    refuseIf(validateJson(schemaOf(tool), args));
    refuseIf(cancelled.aborted ? 'Cancelled' : tool.effect === 'reads' || tool.checksItself ? undefined : this.about.whyNoEdits());
    return tool.run(args, cancelled);
  }

  /** An edit is running or waiting. It may be playing notes, and whatever takes long would make them late. */
  get isEditing(): boolean {
    return this.editing > 0;
  }

  /**
   * For a look at Logic's windows, which may not come in the middle of an
   * edit: `ifEditing` instead while one is running or waiting, and none starts
   * until the look is over.
   */
  async between<T>(look: () => Promise<T>, ifEditing: () => T): Promise<T> {
    if (this.editing > 0) return ifEditing();
    const done = look();
    this.edits = Promise.allSettled([this.edits, done]);
    return done;
  }

  /**
   * Serve one connection until it closes. Then all its calls are cancelled, as
   * nobody waits for them any more, and this ends when the edit under way has
   * let go.
   */
  async serve(conn: McplConnection): Promise<void> {
    this.conn = conn;
    this.grant = emptyGrantState();
    conn.on('error', (error) => this.log('connection', error));
    try {
      for (;;) {
        const message = await conn.nextMessage();
        if (message.type === 'request') void this.answer(conn, message.request);
        else this.hear(message.notification.method, message.notification.params);
      }
    } catch (error) {
      if (!(error instanceof ConnectionClosedError)) throw error;
    } finally {
      conn.close();
      for (const call of this.open.values()) call.abort();
      await this.edits;
    }
  }

  /**
   * Tell the host what happened. True when the host took the event; false when
   * it hasn't allowed events, refused this one, or didn't answer. Never rejects.
   */
  async push({ text, tags, at = new Date() }: LogicEvent): Promise<boolean> {
    if (!this.conn || !this.mayPush) return false;
    try {
      const event: PushEventParams = {
        featureSet: EVENTS,
        eventId: randomUUID(),
        timestamp: at.toISOString(),
        tags,
        payload: { content: [textContent(text)] },
      };
      const result = await this.conn.sendRequest(method.PUSH_EVENT, event) as PushEventResult | null;
      return result?.accepted === true;
    } catch (error) {
      this.log('push', error);
      return false;
    }
  }

  /** Whether the host takes events. */
  get mayPush(): boolean {
    return this.grant.ready
      && capabilityGranted(this.grant.effectiveCapabilities, 'pushEvents')
      && featureSetSelected(this.grant, EVENTS);
  }

  /** Answers a request, unless it was cancelled: then nobody waits for one. */
  private async answer(conn: McplConnection, request: JsonRpcRequest): Promise<void> {
    const call = new AbortController();
    this.open.set(request.id, call);
    try {
      const promised = this.handle(conn, request.method, (request.params ?? {}) as Record<string, any>, call.signal);
      // Without a needless await: the reply to a policy must leave before any push it allows.
      const result = promised instanceof Promise ? await promised : promised;
      if (!call.signal.aborted) conn.sendResponse(request.id, result);
    } catch (error) {
      if (error instanceof RpcError) conn.sendError(request.id, error.code, error.message, error.data);
      else conn.sendError(request.id, -32603, messageOf(error));
    } finally {
      this.open.delete(request.id);
    }
  }

  private handle(conn: McplConnection, name: string, params: Record<string, any>, cancelled: AbortSignal): unknown {
    switch (name) {
      case method.INITIALIZE: return this.initialize(params);
      case method.FEATURE_SETS_UPDATE: return this.takePolicy(params);
      case 'ping': return {};
      case 'tools/list': return { tools: [...this.tools.values()].map((tool) => listed(tool, this.schemaOf(tool))) };
      case 'tools/call': return this.call(conn, params, cancelled);
      default: throw new RpcError(-32601, `Method not found: ${name}`);
    }
  }

  private initialize(params: Record<string, any>): unknown {
    const mcpl = params.capabilities?.experimental?.mcpl && { version: '0.5', pushEvents: true, featureSets };
    return {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {}, ...(mcpl && { experimental: { mcpl } }) },
      serverInfo: { name: 'logic-mcpl', version: this.about.version },
      ...(this.about.instructions && { instructions: this.about.instructions((tool, arg) => this.has(tool, arg)) }),
    };
  }

  /** The host says what we may do, and we answer with what we will go without. */
  private takePolicy(params: FeatureSetsUpdateParams): FeatureSetsUpdateResult {
    this.grant = emptyGrantState(); // stays so if the policy turns out to be broken
    const { state, malformed, conflicts } = grantFromUpdate(null, params, 'request');
    if (malformed) throw new RpcError(-32602, `Both granted and denied: ${conflicts.join(', ')}`);
    this.grant = state;
    if (this.mayPush) return { accepted: true };
    const granted = capabilityGranted(state.effectiveCapabilities, 'pushEvents');
    return {
      accepted: true,
      mode: 'degraded',
      unavailableFeatures: [{ featureSet: EVENTS, missingCapabilities: granted ? [] : ['pushEvents'], effect: 'disabled' }],
      notes: ['No events will be sent. All tools still work.'],
    };
  }

  private hear(name: string, params: unknown): void {
    if (name === 'notifications/cancelled') {
      const { requestId } = (params ?? {}) as { requestId: JsonRpcId };
      this.open.get(requestId)?.abort();
    }
    if (name !== method.FEATURE_SETS_UPDATE) return;
    try {
      this.grant = grantFromUpdate(this.grant, (params ?? {}) as FeatureSetsUpdateParams, 'notification').state;
    } catch (error) {
      this.log(name, error);
    }
  }

  private async call(conn: McplConnection, { name, arguments: args = {}, _meta: meta }: Record<string, any>, cancelled: AbortSignal): Promise<{ content: ContentBlock[]; isError?: true }> {
    const tool = this.tools.get(String(name));
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(name)}`);
    /** Nobody gets the answer to an edit that was cut off. But it may be the only trace of a take that couldn't be ended. */
    const trace = (answer: unknown) => {
      if (cancelled.aborted && tool.effect !== 'reads') this.log(`${tool.name}, cut off`, answer);
    };
    const { clock } = this.about;
    const call = clock && new Call(tool.name, () => clock.now());
    const quiet = clock && call ? this.giveSigns(conn, clock, call, meta?.progressToken, cancelled) : undefined;
    try {
      refuseIf(validateJson(this.schemaOf(tool), args));
      const work = () => (tool.effect === 'reads' ? this.read(tool, args, cancelled) : this.edit(tool, args, cancelled));
      const answer = await (call ? inCall(call, work) : work());
      if (typeof answer !== 'string') return { content: answer };
      trace(answer);
      return { content: [textContent(answer)] };
    } catch (error) {
      trace(error);
      return { content: [textContent(messageOf(error))], isError: true };
    } finally {
      quiet?.();
    }
  }

  /** As long as the call takes, the client hears every now and then what it is at, if it has given a token for that. Returns what ends it. */
  private giveSigns(conn: McplConnection, clock: Clock, call: Call, token: unknown, cancelled: AbortSignal): () => void {
    if (token === undefined) return () => {};
    let stop = () => {};
    const next = () => {
      stop = clock.after(SIGN_MS, () => {
        if (cancelled.aborted) return; // nobody waits any more
        conn.sendNotification('notifications/progress', { progressToken: token, progress: Math.round(call.tookMs / 1000), message: call.says() });
        next();
      });
    };
    next();
    return () => stop();
  }

  private read(tool: Tool, args: unknown, cancelled: AbortSignal): Promise<Answer> {
    const run = async () => tool.run(args, cancelled);
    return this.editing ? run() : this.toItsEnd(run());
  }

  /** What one tool takes, and for every edit when it is to happen. */
  private schemaOf(tool: Tool): JsonSchema {
    const schema = schemaOf(tool);
    return tool.effect === 'edits' && this.about.gap ? { ...schema, properties: { ...tool.args, when: WHEN } } : schema;
  }

  private edit(tool: Tool, { when, ...args }: { when?: 'now' | 'next gap' }, cancelled: AbortSignal): Promise<Answer> {
    const { conn, edits } = this;
    const call = thisCall();
    const run = async () => tool.run(args, cancelled);
    let done: Promise<Answer>;
    if (tool.duringTake?.(args)) {
      done = run();
    } else {
      refuseIf(this.busy);
      this.busy = tool.busy;
      const free = this.editing ? doing(() => (this.running ? `waiting until ${this.running.tool} is done` : 'waiting for its turn'), () => edits) : edits;
      const mayBegin = () => refuseIf(cancelled.aborted ? 'Cancelled' : conn?.isClosed ? 'The client hung up' : tool.checksItself ? undefined : this.about.whyNoEdits());
      done = free.then(async () => {
        mayBegin();
        this.running = call;
        if (when === 'next gap') {
          await this.about.gap?.(cancelled);
          mayBegin(); // that can take a while
        }
        return this.inItsSong(tool, async () => {
          await this.about.begins?.(tool.still === true);
          return run();
        });
      }).finally(() => {
        if (tool.busy) this.busy = undefined;
        if (this.running === call) this.running = undefined;
      });
    }
    this.editing++;
    this.edits = Promise.allSettled([edits, done]).finally(() => { this.editing--; });
    return done;
  }

  private async inItsSong({ song }: Tool, run: () => Promise<Answer>): Promise<Answer> {
    const { sameSong } = this.about;
    if (!sameSong) return this.toItsEnd(run(), true);
    let well = false;
    try {
      refuseIf(await sameSong.begins(song));
      const answer = await this.toItsEnd(run(), true);
      well = true;
      return answer;
    } finally {
      await sameSong.ends(song, well);
    }
  }

  private async toItsEnd(run: Promise<Answer>, edited = false): Promise<Answer> {
    const { givesBack, afterwards } = this.about;
    if (!afterwards && !(edited && givesBack)) return run;
    const also = async () => {
      const said: (string | undefined)[] = [];
      for (const ask of [edited ? givesBack : undefined, afterwards]) {
        said.push(await ask?.().catch((error: unknown) => { this.log('afterwards', error); return undefined; }));
      }
      return said.filter(Boolean).join(' ') || undefined;
    };
    let answer: Answer;
    try {
      answer = await run;
    } catch (error) {
      const more = await also();
      throw more ? new Error(`${messageOf(error)} ${more}`) : error;
    }
    const more = await also();
    if (!more) return answer;
    return typeof answer === 'string' ? `${answer}\n${more}` : [...answer, textContent(more)];
  }

  private log(where: string, error: unknown): void {
    this.about.log?.(`${where}: ${messageOf(error)}`);
  }
}

function schemaOf({ args = {}, required = [] }: Tool): JsonSchema {
  return { type: 'object', properties: args, required, additionalProperties: false };
}

const WHEN: JsonSchema = { enum: ['now', 'next gap'], description: '"now" if left out, also while the person plays or works in Logic: they get back at once what it takes from them. "next gap" waits until they pause' };

function listed(tool: Tool, inputSchema: JsonSchema): unknown {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema,
    annotations: { readOnlyHint: tool.effect === 'reads' },
  };
}

function refuseIf(why: string | null | undefined): void {
  if (why) throw new Error(`${why}. Nothing was done.`);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
