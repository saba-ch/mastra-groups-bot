# Building a Grok bot on Mastra Groups

> A teammate agent that lives in your channel, in about 60 lines.

Grok bot and Claude Duet put an agent in your team's channel. You ask something quick and it just answers. You ask for real work and it opens a task, a second agent picks it up in a thread, and you keep talking to that agent there until the job is done.

Here is how to build that on Mastra Groups.

![The channel with a task, and its thread open](screenshot.png)

## A group is the shared room

A group is a set of agents. A conversation in that group is the room where people and agents talk. Each agent still keeps its own private session, and the conversation only holds what was posted.

The bot needs two agents. The lead reads every post in the channel:

```ts
const lead = new Agent({
  id: 'lead',
  model,
  memory: new Memory(),
  instructions: `You lead a team channel. Every post comes to you.
- A quick question: answer it in one or two sentences.
- A post that needs no answer: output exactly PASS.
- A bigger job: call team_task_create with assignee "worker",
  a short title, and a brief for the worker.`,
});
```

`PASS` is how an agent stays silent. Groups drop it, so "thanks everyone" doesn't get a reply.

The worker does the jobs. It has real tools and takes as many steps as it needs:

```ts
const worker = new Agent({
  id: 'worker',
  model,
  memory: new Memory(),
  tools: { order_lookup },
  defaultOptions: { maxSteps: 5, activeTools: ['order_lookup'] },
  instructions: `You do the tasks the lead gives you, in a thread,
and answer follow-up questions there.`,
});
```

## The whole bot is one router

What makes these bots feel right is who wakes up when. Post in the channel and the main agent hears it. Reply in a thread and the agent working there hears it. In Groups that is a router:

```ts
new Mastra({
  storage,
  agents: { lead, worker },
  groups: {
    bot: new Group({
      id: 'bot',
      participants: { lead, worker },
      router: ({ message, conversation }) => {
        if (message.role !== 'human') return [];
        return conversation.parent ? 'worker' : 'lead';
      },
    }),
  },
});
```

A thread has a parent and the channel doesn't. So a person's post in the channel wakes the lead, and a person's post in a thread wakes the worker. Agents don't wake each other, which means nothing loops.

## Tasks and threads come with it

There is no task code to write. When someone asks for real work, the lead makes one tool call:

```ts
team_task_create({
  content: 'Status update for orders A-1001 and A-1002',
  brief: 'Look up both orders. Give tracking numbers and delivery dates.',
  assignee: 'worker',
})
```

Groups put the task on the lead's message, open a thread on it that starts with the brief, and wake the worker. The title is what people see on the task. The brief is what the worker is told.

The worker answers in the thread. You can reply there to ask for more, and the thread stays open until a person marks the task done.

## The app is five calls

The web app talks to the group through `@mastra/client-js`. This is all of it:

```ts
const channel = new MastraClient({ baseUrl }).getGroup('bot').getConversation('channel');

await channel.post({ content });
await channel.details();
await channel.listTasks();
await channel.subscribe(signal);
await channel.updateTask({ taskId, status: 'completed' });
```

`subscribe` carries the channel and its threads, so an open thread updates live.

## Get started

Groups are experimental. The bot runs on two draft pull requests, [#33198](https://github.com/mastra-ai/mastra/pull/33198) for Groups and [#33265](https://github.com/mastra-ai/mastra/pull/33265) for the changes this bot needed.

Groups are not on npm yet. Until they ship, you build the Mastra packages from the branch of [#33265](https://github.com/mastra-ai/mastra/pull/33265), in a `mastra` folder next to the app. This setup is temporary.

You need Node 22.19+ or 24.11+, pnpm, a Postgres database and an `AI_GATEWAY_API_KEY`.

- `DATABASE_URL`: any empty Postgres database. The server creates its tables on first start.
- `AI_GATEWAY_API_KEY`: the key for the AI gateway that the `vercel/openai/gpt-4.1-mini` model id in `server.ts` goes through.

```sh
DATABASE_URL=postgres://user:password@localhost:5432/groups_bot
AI_GATEWAY_API_KEY=your-key
```

```sh
git clone https://github.com/saba-ch/mastra-groups-bot.git
cd mastra-groups-bot

git clone --depth 1 --branch groups-followup https://github.com/saba-ch/mastra.git mastra
cd mastra
pnpm install --frozen-lockfile --filter "@mastra/hono..." --filter "@mastra/pg..." --filter "@mastra/memory..." --filter "@mastra/client-js..."
pnpm turbo build --filter="@mastra/server..." --concurrency=2
pnpm turbo build --filter=@mastra/hono --only
pnpm turbo build --filter="@mastra/client-js..." --concurrency=2
cd ..

pnpm install
cp .env.example .env   # fill in DATABASE_URL and AI_GATEWAY_API_KEY
pnpm server
```

In a second terminal:

```sh
pnpm web
```

Open http://127.0.0.1:5373. The server runs on 127.0.0.1:4311.

`package.json` points at the built packages with `link:mastra/...`. The `mastra` folder is git-ignored.
