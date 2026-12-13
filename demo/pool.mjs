import { Worker } from 'node:worker_threads';
import { error } from './request.mjs';

const busy = () => error(503, 'The demo is busy. Please try again in a moment.');
const timeout = () => error(503, 'The calculation took too long. Please try again.');

// One bounded calculation at a time, including proof rechecks. Reuse the worker
// between requests and discard its entire cache on timeout or unexpected exit.
export function calculator() {
  let worker,
    active,
    retiring,
    closed = false;
  const queue = [];
  function settle(job, problem, result) {
    clearTimeout(job.timer);
    job.signal.removeEventListener('abort', job.cancel);
    if (problem) job.reject(problem);
    else job.resolve(result);
  }
  function retire(problem) {
    const old = worker;
    if (!old) return;
    worker = undefined;
    retiring = old.terminate().finally(() => {
      retiring = undefined;
      pump();
    });
    if (active) {
      settle(active, problem);
      active = undefined;
    }
  }
  function start() {
    const instance = new Worker(new URL('./worker.mjs', import.meta.url), {
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 12, stackSizeMb: 4 },
    });
    instance.on('message', (result) => {
      if (worker !== instance || !active) return;
      const fault = result?.stale
        ? error(409, 'This example changed. Reload it to obtain a fresh proof.')
        : result?.unavailable
          ? busy()
          : null;
      settle(active, fault, result);
      active = undefined;
      pump();
    });
    const failed = () => {
      if (worker === instance) retire(busy());
    };
    instance.on('error', failed);
    instance.on('exit', failed);
    return instance;
  }
  function pump() {
    if (closed || retiring || active || !queue.length) return;
    active = queue.shift();
    try {
      worker ??= start();
      worker.postMessage(active.input);
    } catch {
      if (worker) retire(busy());
      else {
        settle(active, busy());
        active = undefined;
        pump();
      }
    }
  }
  return {
    run(input, signal) {
      if (closed || signal.aborted || queue.length >= 5) return Promise.reject(busy());
      return new Promise((resolve, reject) => {
        const job = { input, signal, resolve, reject };
        const remove = (problem) => {
          if (active === job) return retire(problem);
          const i = queue.indexOf(job);
          if (i >= 0) {
            queue.splice(i, 1);
            settle(job, problem);
          }
        };
        job.timer = setTimeout(() => remove(timeout()), 4500);
        // Discard queued work on disconnect. Active work remains within its original
        // deadline so moving the slider cannot cause repeated worker restarts.
        job.cancel = () => {
          if (active !== job) remove(busy());
        };
        signal.addEventListener('abort', job.cancel, { once: true });
        queue.push(job);
        pump();
      });
    },
    async close() {
      closed = true;
      for (const job of queue.splice(0)) settle(job, busy());
      retire(busy());
      await retiring;
    },
  };
}
