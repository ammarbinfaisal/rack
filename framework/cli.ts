import { readdir, stat } from 'node:fs/promises';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, createServer as createViteServer, type InlineConfig } from 'vite';
import rack from 'rack/vite';
import { serveRoute, serveStatic, type Assets } from './http.js';
import type { ServerManifest } from './response.js';
import { browserDevPath, browserModule, frameworkRoot, routerPlugin, serverModule } from './vite.js';

const output = '.rack';

function config(root: string): InlineConfig {
  return {
    root,
    appType: 'custom',
    configFile: false,
    cacheDir: join(root, output, 'vite'),
    plugins: [routerPlugin(root), rack()],
    ssr: { noExternal: ['rack'] },
    optimizeDeps: { noDiscovery: true, include: [] },
  };
}

async function buildApp(root: string) {
  await build({
    ...config(root),
    build: {
      outDir: join(root, output, 'client'),
      emptyOutDir: true,
      cssCodeSplit: false,
      rollupOptions: { input: browserModule, output: { entryFileNames: 'rack-client.js' } },
    },
  });
  await build({
    ...config(root),
    publicDir: false,
    build: {
      outDir: join(root, output, 'server'),
      emptyOutDir: true,
      ssr: true,
      target: 'node20',
      rollupOptions: {
        input: serverModule,
        output: { entryFileNames: 'server.mjs', chunkFileNames: 'chunks/[name]-[hash].mjs' },
      },
    },
  });
}

function respondError(error: unknown, res: ServerResponse) {
  console.error(error);
  if (res.headersSent) {
    res.end();
    return;
  }
  const status = error instanceof URIError ? 400 : 500;
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(status === 400 ? 'Bad request' : 'Internal server error');
}

async function listen(root: string, host: string, port: number, development: boolean) {
  const server = createHttpServer();
  let handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  let close = async () => {};
  if (development) {
    const vite = await createViteServer({
      ...config(root),
      server: { middlewareMode: true, fs: { allow: [root, frameworkRoot] }, hmr: { server } },
    });
    const assets = { script: browserDevPath, refresh: '/@vite/client' };
    close = () => vite.close();
    handler = (req, res) => new Promise((resolveRequest, reject) => {
      vite.middlewares(req, res, (error: unknown) => {
        if (error) return reject(error);
        void (async () => {
          const app = await vite.ssrLoadModule(serverModule) as ServerManifest;
          await serveRoute(req, res, app, assets, error => {
            if (error instanceof Error) vite.ssrFixStacktrace(error);
            console.error(error);
          });
        })().then(resolveRequest, reject);
      });
    });
  } else {
    const clientDir = join(root, output, 'client');
    const moduleFile = join(root, output, 'server', 'server.mjs');
    if (!(await stat(moduleFile).catch(() => undefined))?.isFile()) {
      throw new Error('Rack build output is missing. Run `rack build` first.');
    }
    const app = await import(pathToFileURL(moduleFile).href) as ServerManifest;
    const files = await readdir(join(clientDir, 'assets')).catch(() => []);
    const assets: Assets = {
      script: '/rack-client.js',
      styles: files.filter(file => file.endsWith('.css')).map(file => `/assets/${encodeURIComponent(file)}`),
    };
    handler = async (req, res) => {
      if (!await serveStatic(req, res, clientDir)) await serveRoute(req, res, app, assets, console.error);
    };
  }

  server.on('request', (req, res) => { void handler(req, res).catch(error => respondError(error, res)); });
  try {
    await new Promise<void>((ready, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        ready();
      });
    });
  } catch (error) {
    await close();
    throw error;
  }
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const displayedHost = host.includes(':') ? `[${host}]` : host;
  console.log(`Rack ${development ? 'dev' : 'start'} http://${displayedHost}:${actualPort}`);

  const stop = () => {
    server.close();
    void close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

const usage = 'Usage: rack <dev|build|start> [directory] [--host <hostname>] [--port <port>]';

export async function main(args = process.argv.slice(2)) {
  const [command, ...flags] = args;
  if (!command || command === '--help' || command === '-h' || flags.includes('--help')) {
    console.log(usage);
    return;
  }
  if (!['dev', 'build', 'start'].includes(command)) throw new Error(`Unknown command ${command}\n${usage}`);

  let directory: string | undefined;
  let host = '127.0.0.1';
  let port = Number(process.env.PORT ?? 3000);
  for (let index = 0; index < flags.length; index++) {
    const arg = flags[index];
    if (arg === '--host') host = flags[index + 1] && !flags[index + 1].startsWith('-') ? flags[++index] : '0.0.0.0';
    else if (arg.startsWith('--host=')) host = arg.slice('--host='.length);
    else if (arg === '--port' || arg === '-p') port = Number(flags[++index]);
    else if (arg.startsWith('--port=')) port = Number(arg.slice('--port='.length));
    else if (arg.startsWith('-') || directory) throw new Error(`Unknown argument ${arg}\n${usage}`);
    else directory = arg;
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer from 0 to 65535.');
  const root = resolve(directory ?? process.cwd());
  if (command !== 'start' && !(await stat(join(root, 'app')).catch(() => undefined))?.isDirectory()) {
    throw new Error(`No app directory found in ${root}`);
  }
  if (command === 'build') await buildApp(root);
  else await listen(root, host, port, command === 'dev');
}
