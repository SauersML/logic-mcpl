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
  ContentBlock, FeatureSetDeclaration, FeatureSetsUpdateParams, FeatureSetsUpdateResult, JsonRpcRequest,
  McplConnection, PushEventParams, PushEventResult,
} from '@animalabs/mcpl-core';
import { validateJson } from '@animalabs/mcpl-core/toolsets';
import type { JsonSchema } from '@animalabs/mcpl-core/toolsets';
import { ontology } from './tags.js';
import type { LogicTag } from './tags.js';

export type Answer = string | ContentBlock[];

export interface Tool {
  name: string;
  description: string;
  /**
   * Reads may overlap. Edits run one after another, and are refused while the
   * person records. That is checked once, as an edit starts: a slow one looks again itself.
   */
  effect: 'reads' | 'edits';
  /** For a tool that edits: the calls that are fine during a take all the same, such as "stop". They never wait. */
  duringTake?(args: any): boolean;
  /** A JSON Schema for each argument. Any other argument is refused. */
  args?: Record<string, JsonSchema>;
  required?: string[];
  /** Gets arguments that fit `args`. Throw to report a failure: the agent sees the message. */
  run(args: any): Answer | Promise<Answer>;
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

  constructor(private readonly about: {
    version: string;
    instructions?: string;
    /**
     * Asked as each edit starts: why nothing may be edited now ("A take is
     * running"). Not knowing whether Logic records is a reason too.
     */
    whyNoEdits(): string | undefined;
    log?(line: string): void;
  }) {}

  add(...tools: Tool[]): this {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) throw new Error(`There are two tools named ${tool.name}`);
      this.tools.set(tool.name, tool);
    }
    return this;
  }

  /** Serve one connection until it closes and the edit under way, if any, has ended. */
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
      await this.edits;
    }
  }

  /**
   * Tell the host what happened. True when the host took the event; false when
   * it hasn't allowed events, refused this one, or didn't answer. Never rejects.
   */
  async push({ text, tags, at = new Date() }: LogicEvent): Promise<boolean> {
    if (!this.conn || !this.mayPush()) return false;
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

  private mayPush(): boolean {
    return this.grant.ready
      && capabilityGranted(this.grant.effectiveCapabilities, 'pushEvents')
      && featureSetSelected(this.grant, EVENTS);
  }

  private async answer(conn: McplConnection, request: JsonRpcRequest): Promise<void> {
    try {
      const result = this.handle(request.method, (request.params ?? {}) as Record<string, any>);
      // Without a needless await: the reply to a policy must leave before any push it allows.
      conn.sendResponse(request.id, result instanceof Promise ? await result : result);
    } catch (error) {
      if (error instanceof RpcError) conn.sendError(request.id, error.code, error.message, error.data);
      else conn.sendError(request.id, -32603, messageOf(error));
    }
  }

  private handle(name: string, params: Record<string, any>): unknown {
    switch (name) {
      case method.INITIALIZE: return this.initialize(params);
      case method.FEATURE_SETS_UPDATE: return this.takePolicy(params);
      case 'ping': return {};
      case 'tools/list': return { tools: [...this.tools.values()].map(listed) };
      case 'tools/call': return this.call(params.name, params.arguments ?? {});
      default: throw new RpcError(-32601, `Method not found: ${name}`);
    }
  }

  private initialize(params: Record<string, any>): unknown {
    const mcpl = params.capabilities?.experimental?.mcpl && { version: '0.5', pushEvents: true, featureSets };
    return {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {}, ...(mcpl && { experimental: { mcpl } }) },
      serverInfo: { name: 'logic-mcpl', version: this.about.version },
      ...(this.about.instructions && { instructions: this.about.instructions }),
    };
  }

  /** The host says what we may do, and we answer with what we will go without. */
  private takePolicy(params: FeatureSetsUpdateParams): FeatureSetsUpdateResult {
    this.grant = emptyGrantState(); // stays so if the policy turns out to be broken
    const { state, malformed, conflicts } = grantFromUpdate(null, params, 'request');
    if (malformed) throw new RpcError(-32602, `Both granted and denied: ${conflicts.join(', ')}`);
    this.grant = state;
    if (this.mayPush()) return { accepted: true };
    const granted = capabilityGranted(state.effectiveCapabilities, 'pushEvents');
    return {
      accepted: true,
      mode: 'degraded',
      unavailableFeatures: [{ featureSet: EVENTS, missingCapabilities: granted ? [] : ['pushEvents'], effect: 'disabled' }],
      notes: ['No events will be sent. All tools still work.'],
    };
  }

  private hear(name: string, params: unknown): void {
    if (name !== method.FEATURE_SETS_UPDATE) return;
    try {
      this.grant = grantFromUpdate(this.grant, (params ?? {}) as FeatureSetsUpdateParams, 'notification').state;
    } catch (error) {
      this.log(name, error);
    }
  }

  private async call(name: unknown, args: unknown): Promise<{ content: ContentBlock[]; isError?: true }> {
    const tool = this.tools.get(String(name));
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(name)}`);
    try {
      const wrong = validateJson(schemaOf(tool), args);
      if (wrong) throw new Error(`${wrong}. Nothing was done.`);
      const answer = await (tool.effect === 'reads' ? tool.run(args) : this.edit(tool, args));
      return { content: typeof answer === 'string' ? [textContent(answer)] : answer };
    } catch (error) {
      return { content: [textContent(messageOf(error))], isError: true };
    }
  }

  private edit(tool: Tool, args: unknown): Promise<Answer> {
    const { conn, edits } = this;
    const run = async () => tool.run(args);
    const done = tool.duringTake?.(args) ? run() : edits.then(() => {
      const no = conn?.isClosed ? 'The client hung up' : this.about.whyNoEdits();
      if (no) throw new Error(`${no}. Nothing was done.`);
      return run();
    });
    this.edits = Promise.allSettled([edits, done]);
    return done;
  }

  private log(where: string, error: unknown): void {
    this.about.log?.(`${where}: ${messageOf(error)}`);
  }
}

function schemaOf({ args = {}, required = [] }: Tool): JsonSchema {
  return { type: 'object', properties: args, required, additionalProperties: false };
}

function listed(tool: Tool): unknown {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: schemaOf(tool),
    annotations: { readOnlyHint: tool.effect === 'reads' },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
