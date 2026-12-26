import worker from './worker';
import { startHttp } from './http';

void startHttp(worker.fetch)
  .then((server) => {
    const address = server.address();
    if (address && typeof address !== 'string') {
      const host = address.family === 'IPv6' ? '[' + address.address + ']' : address.address;
      console.error('HumanTest listening at http://' + host + ':' + address.port + '/');
    }
    for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
  })
  .catch(() => {
    console.error(
      'HumanTest could not start. Check HOST, PORT, HUMANTEST_PUBLIC_ORIGIN and the port availability.',
    );
    process.exitCode = 1;
  });
