# Build a channel bot on Mastra Groups

A bot that lives in your team's channel. Ask it something quick and it answers. Ask for something bigger and it opens a task, hands it to a worker in a thread, and you follow up right there.

It is two agents, one group and a one-line router. About 60 lines of server code.

> Groups are experimental. This runs on the draft pull requests [#33198](https://github.com/mastra-ai/mastra/pull/33198) and [#33265](https://github.com/mastra-ai/mastra/pull/33265).

![The channel with a task, and its thread open](screenshot.png)

## How it behaves

```
you:      how many days are in a leap year?
lead:     A leap year has 366 days.

you:      write a status update for orders A-1001 and A-1002
lead:     I have started a task for that.
          [ Status update for orders A-1001 and A-1002 · working ]

            in the thread
            worker:  Order A-1001 shipped, tracking PX-48213-QL…
            you:     and A-1003?
            worker:  A-1003 is delayed, expected January 8.

you:      click Mark done
```

## 1. Two agents

The lead reads every post. It answers, stays silent, or makes a task.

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

The worker does the jobs. It has real tools and its own private session for every thread.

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

## 2. One group, one router

The router decides who wakes up for each post. This one line is the whole bot.

```ts
new Mastra({
  storage: new PostgresStore({ ... }),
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

- A post in the channel wakes the lead.
- A post in a thread wakes the worker.
- Agents don't wake each other, so nothing loops.

## 3. Tasks and threads come with Groups

You don't build these. When the lead calls `team_task_create`, Groups do the rest.

```
lead:    team_task_create({ content: "Status update for A-1001 and A-1002",
                            brief: "Look up both orders. Give tracking and delivery dates…",
                            assignee: "worker" })
Groups:  put the task on the lead's message
Groups:  open a thread on it, starting with the brief
Groups:  wake the worker
```

The thread stays open until someone marks the task done.

## 4. The client

The web app is five calls.

```ts
const channel = new MastraClient({ baseUrl }).getGroup('bot').getConversation('channel');

await channel.post({ content });                             // send a message
await channel.details();                                     // read messages
await channel.listTasks();                                   // read tasks
await channel.subscribe(signal);                             // live updates, threads included
await channel.updateTask({ taskId, status: 'completed' });   // mark done
```

## What you get for free

- **Private agent sessions.** The channel holds only what was posted. Each agent's tool calls and reasoning stay in its own thread.
- **Silence.** An agent that outputs `PASS` posts nothing.
- **Storage.** It uses the memory tables you already have.
- **Slack and Discord.** A group can be connected to a chat platform with `channels`.

## Not there yet

- No sandbox per task.
- Three task states: pending, in progress, completed.
- Every person is named "You".

## Run it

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
