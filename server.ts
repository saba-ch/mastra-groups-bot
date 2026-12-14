import { serve } from '@hono/node-server';
import { Agent } from '@mastra/core/agent';
import { Group } from '@mastra/core/conversation';
import { Mastra } from '@mastra/core/mastra';
import { createTool } from '@mastra/core/tools';
import { MastraServer } from '@mastra/hono';
import { Memory } from '@mastra/memory';
import { PostgresStore } from '@mastra/pg';
import { Hono } from 'hono';
import { z } from 'zod';

const model = 'vercel/openai/gpt-4.1-mini';

const orders: Record<string, { status: string; carrier: string; tracking: string; eta: string }> = {
  'A-1001': { status: 'shipped', carrier: 'parcel post', tracking: 'PX-48213-QL', eta: '2026-12-17' },
  'A-1002': { status: 'packing', carrier: 'courier', tracking: 'not assigned yet', eta: '2026-12-19' },
  'A-1003': { status: 'delayed, waiting for stock', carrier: 'courier', tracking: 'not assigned yet', eta: '2027-01-08' },
};

const lead = new Agent({
  id: 'lead',
  name: 'Lead',
  model,
  memory: new Memory(),
  instructions: `You lead a team channel. People post in it, and every post comes to you.
- A quick question: answer it yourself in one or two plain sentences.
- A post that needs no answer from you (thanks, chit-chat, people talking to each other): output exactly PASS.
- A bigger job (writing something, looking up orders, research, a plan, a list, anything that takes more than a quick answer): call team_task_create with assignee "worker", a short title as content, and a brief for the worker: what to do, what the person asked for, and what a good result looks like. Then reply in one short sentence that you started a task for it.
You cannot look up orders yourself; the worker can.`,
});

const worker = new Agent({
  id: 'worker',
  name: 'Worker',
  model,
  memory: new Memory(),
  tools: {
    order_lookup: createTool({
      id: 'order_lookup',
      description: 'Look up an order by its id, for example A-1001. Returns its status, carrier, tracking number and expected delivery date.',
      inputSchema: z.object({ orderId: z.string() }),
      execute: async ({ orderId }) => orders[orderId] ?? { error: `No order ${orderId}` },
    }),
  },
  // Groups' turn prompt tells agents to complete tasks with team_task_update, which closes the thread; here a person marks tasks done.
  defaultOptions: { maxSteps: 5, activeTools: ['order_lookup'] },
  instructions: `You do the tasks the lead gives you, in a thread, and answer people's follow-up questions there.
Look up every order with order_lookup; never guess order details. Reply with the full result as plain text.`,
});

const mastra = new Mastra({
  storage: new PostgresStore({ id: 'groups-bot', connectionString: process.env.DATABASE_URL! }),
  agents: { lead, worker },
  groups: {
    bot: new Group({
      id: 'bot',
      name: 'Bot',
      participants: { lead, worker },
      router: ({ message, conversation }) => {
        if (message.role !== 'human') return [];
        return conversation.parent ? 'worker' : 'lead';
      },
    }),
  },
});

// Without auth, the REST routes keep conversations under the resource 'studio'. Saving the same id again is an upsert.
await mastra.getGroup('bot', { resourceId: 'studio' }).createConversation({ id: 'channel', title: 'channel' });

const app = new Hono();
await new MastraServer({ app, mastra, prefix: '/api' }).init();
serve({ fetch: app.fetch, port: 4311, hostname: '127.0.0.1' }, () => console.log('ready on 127.0.0.1:4311'));
