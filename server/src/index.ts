import { startServer } from './server.js';

const server = await startServer();
console.log('CGX http://127.0.0.1:' + server.port);
const close = () => { void server.close().catch(error => { console.error(error); process.exitCode = 1; }); };
process.once('SIGINT',close);
process.once('SIGTERM',close);
