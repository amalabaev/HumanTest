import { fork } from 'node:child_process';
import { join } from 'node:path';
import { once } from 'node:events';

interface Stats {
  visible: number;
  disk: number;
  writes: number;
  postAttempts: number;
}
export type Storage = 'disk' | 'temporary';
export async function startShelf(directory: string, storage: Storage, phase: 'create' | 'read') {
  const worker = fork(join(__dirname, 'service.cjs'), [directory, storage, phase], {
    execArgv: ['--no-warnings'],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  let timer: ReturnType<typeof setTimeout>;
  const done = once(worker, 'exit').then(([code]) => code as number);
  const ready = new Promise<string>((resolve, reject) => {
    timer = setTimeout(() => {
      worker.kill();
      reject(new Error('shelf startup timed out'));
    }, 10_000);
    worker.once('message', (m: { url: string }) => resolve(m.url));
    worker.once('error', reject);
    done.then(() => reject(new Error('shelf closed before it became ready'))).catch(reject);
  });
  const url = await ready.finally(() => clearTimeout(timer));
  let ending: Promise<Stats> | undefined;
  async function stop() {
    let stats: Stats | undefined;
    worker.once('message', (s: Stats) => {
      stats = s;
    });
    if (worker.connected) worker.send('stop');
    const timeout = setTimeout(() => worker.kill(), 8_000);
    try {
      if ((await done) !== 0 || !stats) throw new Error('shelf stopped unexpectedly');
      return stats;
    } finally {
      clearTimeout(timeout);
    }
  }
  return {
    url,
    pid: worker.pid,
    close() {
      return (ending ??= stop());
    },
  };
}
