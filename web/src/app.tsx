import { MastraClient } from '@mastra/client-js';
import type { GroupTask } from '@mastra/client-js';
import { useEffect, useState } from 'react';

const group = new MastraClient({ baseUrl: window.location.origin }).getGroup('bot');
const channel = group.getConversation('channel');
type Room = Awaited<ReturnType<typeof channel.details>>;

export function App() {
  const [room, setRoom] = useState<Room>();
  const [tasks, setTasks] = useState<GroupTask[]>([]);
  const [thread, setThread] = useState<Room>();
  const [panel, setPanel] = useState<string>();
  const [replying, setReplying] = useState<string>();
  const [draft, setDraft] = useState('');
  const [threadDraft, setThreadDraft] = useState('');

  async function refresh() {
    const [next, board] = await Promise.all([channel.details(), channel.listTasks()]);
    setRoom(next);
    setTasks(board);
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      await refresh();
      const reader = (await channel.subscribe(controller.signal)).getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        if (value.type === 'participant.started') setReplying(value.handle);
        else if (value.type === 'participant.finished') setReplying(undefined);
        else if (value.type === 'thread.message.created')
          setThread(open =>
            open?.id === value.threadId && !open.messages.some(m => m.id === value.message.id)
              ? { ...open, messages: [...open.messages, value.message] }
              : open,
          );
        else if (value.type !== 'message.delta') void refresh();
      }
    })().catch(error => controller.signal.aborted || console.error(error));
    return () => controller.abort();
  }, []);

  const open = tasks.find(task => task.id === panel);
  const threadId = open?.threadId;
  useEffect(() => {
    setThread(undefined);
    if (threadId) void group.getConversation(threadId).details().then(setThread);
  }, [threadId]);

  const status = (task: GroupTask) => {
    if (task.status === 'completed') return 'done';
    if (task.threadId || task.status === 'in_progress') return 'working';
    return 'to do';
  };
  const markDone = async (task: GroupTask) => {
    await channel.updateTask({ taskId: task.id, status: 'completed' });
    await refresh();
  };
  const send = async () => {
    const content = draft.trim();
    if (!content) return;
    setDraft('');
    await channel.post({ content });
  };
  const reply = async () => {
    const content = threadDraft.trim();
    if (!content || !threadId) return;
    setThreadDraft('');
    await group.getConversation(threadId).post({ content });
  };

  return (
    <div className="app">
      <main className="channel">
        <header>
          <h1>channel</h1>
          <button className={panel === 'tasks' ? 'on' : ''} onClick={() => setPanel(panel === 'tasks' ? undefined : 'tasks')}>
            Tasks
          </button>
        </header>
        <ol className="messages">
          {room?.messages.map(message => {
            const task = tasks.find(t => t.id === message.taskId);
            return (
              <li key={message.id} className={message.role}>
                <p>{message.content}</p>
                {task && message.sender === task.createdBy && (
                  <div className="task">
                    <button onClick={() => setPanel(task.id)}>
                      {task.content} · {status(task)}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {replying && <p className="replying">{replying} is replying…</p>}
        <form
          onSubmit={event => {
            event.preventDefault();
            void send();
          }}
        >
          <textarea
            value={draft}
            placeholder="Message the channel"
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button type="submit">Send</button>
        </form>
      </main>
      {panel === 'tasks' && (
        <aside>
          <header>
            <h2>Tasks</h2>
            <button onClick={() => setPanel(undefined)}>Close</button>
          </header>
          <ul className="tasks">
            {tasks.map(task => (
              <li key={task.id}>
                <button className="title" onClick={() => setPanel(task.id)}>
                  {task.content}
                </button>
                <span className="status">{status(task)}</span>
                {status(task) === 'working' && <button onClick={() => markDone(task)}>Mark done</button>}
              </li>
            ))}
          </ul>
        </aside>
      )}
      {open && (
        <aside>
          <header>
            <h2>{open.content}</h2>
            <button onClick={() => setPanel(undefined)}>Close</button>
          </header>
          <p className="status">
            {status(open)}
            {status(open) === 'working' && <button onClick={() => markDone(open)}>Mark done</button>}
          </p>
          <ol className="messages">
            {thread?.messages.map(message => (
              <li key={message.id} className={`${message.role} ${message.sender}`}>
                <p>{message.content}</p>
              </li>
            ))}
          </ol>
          {/* The worker's first turn runs inside the channel's exchange; a post to the thread before it ends would be a second writer. */}
          {open.status !== 'completed' && thread?.messages.some(m => m.sender === open.assignee) && (
            <form
              onSubmit={event => {
                event.preventDefault();
                void reply();
              }}
            >
              <textarea
                value={threadDraft}
                placeholder="Reply in the thread"
                onChange={event => setThreadDraft(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void reply();
                  }
                }}
              />
              <button type="submit">Send</button>
            </form>
          )}
        </aside>
      )}
    </div>
  );
}
