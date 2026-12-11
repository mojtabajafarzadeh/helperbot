import { vi } from 'vitest';

// Queue stand-in: the webhook's send() lands here, and deliverAll() runs the consumer.
export function fakeQueue() {
  const sent = [];
  return {
    sent,
    async send(body) {
      sent.push(body);
    },
  };
}

// Hands every queued update to worker.queue(), as the Queues runtime would.
export async function deliverAll(worker, env) {
  const jobs = env.UPDATES.sent.splice(0);
  if (!jobs.length) return [];
  const messages = jobs.map((body) => ({ body, attempts: 1, ack: vi.fn(), retry: vi.fn() }));
  await worker.queue({ messages }, env);
  return messages;
}

let seq = 0;
export const nextUpdateId = () => ++seq;
