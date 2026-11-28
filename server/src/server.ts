import { buildApp } from './app.js';

export async function startServer(opts: { port?: number; dataDir?: string; webDist?: string; templatesDir?: string; fallbackPort?: boolean } = {}):
  Promise<{ port: number; close(): Promise<void> }> {
  const app = buildApp(opts);
  try {
    const listen = (port: number) => app.listen({ host:'127.0.0.1', port });
    const address = await listen(opts.port ?? Number(process.env.CGX_PORT ?? 4317)).catch(error => {
      if (opts.fallbackPort && error.code === 'EADDRINUSE') return listen(0);
      throw error;
    });
    return { port:Number(new URL(address).port), close:() => app.close() };
  } catch (error) { await app.close(); throw error; }
}
