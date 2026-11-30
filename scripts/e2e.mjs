// Teste de integração ao vivo: sobe PostgreSQL descartável (embedded-postgres do backend),
// aplica as migrations, inicia a API compilada e roda src/test/live.e2e.test.tsx contra ela.
//
//   npm run test:e2e                 → build do backend + teste + desliga tudo
//   npm run test:e2e -- --no-build   → reaproveita o dist/ do backend
//   npm run test:e2e -- --serve      → só sobe banco + API e fica rodando (Ctrl+C encerra)
//
// BACKEND_DIR aponta para o repositório da API (padrão: ../mimo-shake-backend).
// Dados temporários ficam no diretório temporário do sistema e são apagados no fim.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(here, '..');
const backendDir = path.resolve(process.env.BACKEND_DIR || path.join(frontendDir, '..', 'mimo-shake-backend'));
const args = new Set(process.argv.slice(2));
const serveOnly = args.has('--serve');
const skipBuild = args.has('--no-build');
const isWin = process.platform === 'win32';

const ADMIN = {
  name: 'Dona Mimo E2E',
  email: 'admin@e2e.test',
  password: 'senha-e2e-123',
  pin: '2468',
};

function log(msg) {
  console.log(`[e2e] ${msg}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function run(cmd, cmdArgs, opts) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', shell: isWin, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(' ')} falhou (código ${r.status})`);
}

async function waitHealth(url, ms = 60_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      /* ainda subindo */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('API não respondeu /health a tempo');
}

async function main() {
  if (!fs.existsSync(path.join(backendDir, 'package.json'))) throw new Error(`backend não encontrado em ${backendDir}`);
  if (!skipBuild) {
    log('compilando o backend…');
    run('npm', ['run', 'build'], { cwd: backendDir });
  }

  const { default: EmbeddedPostgres } = await import(
    pathToFileURL(path.join(backendDir, 'node_modules', 'embedded-postgres', 'dist', 'index.js')).href
  );
  const pgPort = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimo-e2e-pg-'));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port: pgPort,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });

  let server = null;
  let exitCode = 1;
  const cleanup = async () => {
    if (server && server.exitCode === null) {
      server.kill();
      await new Promise((r) => {
        server.once('exit', r);
        setTimeout(r, 5000);
      });
    }
    try {
      await pg.stop();
    } catch {
      /* já parado */
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  };

  try {
    log(`PostgreSQL temporário na porta ${pgPort} (${dataDir})`);
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('mimo_e2e');
    const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${pgPort}/mimo_e2e?schema=public`;
    run('npx', ['prisma', 'migrate', 'deploy'], { cwd: backendDir, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'pipe' });

    const apiPort = Number(process.env.E2E_API_PORT) || (await freePort());
    const apiUrl = `http://localhost:${apiPort}`;
    server = spawn(process.execPath, ['dist/main.js'], {
      cwd: backendDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        NODE_ENV: 'development',
        PORT: String(apiPort),
        CORS_ORIGIN: 'http://localhost:5173',
        ADMIN_NAME: ADMIN.name,
        ADMIN_EMAIL: ADMIN.email,
        ADMIN_PASSWORD: ADMIN.password,
        ADMIN_PIN: ADMIN.pin,
        LOGIN_RATE_LIMIT: '1000',
        SYNC_RATE_LIMIT: '1000',
      },
    });
    const serverLog = [];
    const keep = (b) => {
      serverLog.push(String(b));
      if (serverLog.length > 400) serverLog.shift();
    };
    server.stdout.on('data', keep);
    server.stderr.on('data', keep);
    await waitHealth(apiUrl);
    log(`API no ar em ${apiUrl}`);

    const testEnv = {
      ...process.env,
      E2E_API_URL: apiUrl,
      VITE_API_URL: apiUrl,
      E2E_ADMIN_EMAIL: ADMIN.email,
      E2E_ADMIN_PASSWORD: ADMIN.password,
      E2E_ADMIN_PIN: ADMIN.pin,
    };

    if (serveOnly) {
      log(`--serve: E2E_API_URL=${apiUrl} · admin ${ADMIN.email} / ${ADMIN.password} · PIN ${ADMIN.pin}`);
      log('Ctrl+C para encerrar');
      await new Promise((resolve) => {
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
        server.once('exit', resolve);
      });
      exitCode = 0;
    } else {
      const r = spawnSync('npx', ['vitest', 'run', 'src/test/live.e2e.test.tsx'], {
        cwd: frontendDir,
        stdio: 'inherit',
        shell: isWin,
        env: testEnv,
      });
      exitCode = r.status ?? 1;
      if (exitCode !== 0) {
        console.error('[e2e] últimas linhas do log da API:');
        console.error(serverLog.slice(-60).join(''));
      }
    }
  } finally {
    log('encerrando API e banco…');
    await cleanup();
  }
  process.exit(exitCode);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
