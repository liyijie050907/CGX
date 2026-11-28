import { buildApp } from './app.js';

export async function startServer(opts: { port?: number; dataDir?: string; webDist?: string } = {}):
  Promise<{ port: number; close(): Promise<void> }> {
  const app = buildApp(opts);
  try {
    const address = await app.listen({ host:'127.0.0.1', port: opts.port ?? Number(process.env.CGX_PORT ?? 4317) });
    return { port:Number(new URL(address).port), close:() => app.close() };
  } catch (error) { await app.close(); throw error; }
}
