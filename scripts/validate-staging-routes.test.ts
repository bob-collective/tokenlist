// Runs validate-staging-routes.ts end to end against a local fake of the
// GitHub API and the Discord webhooks, and checks which messages each webhook
// gets. Every URL and token here is fake.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join('scripts', 'validate-staging-routes.ts');
const REPO = 'example/tokenlist';
const ROLE_ID = '123456789';
const ISSUE_URL = `https://github.com/${REPO}/issues/7`;
const MAIN_TOKEN = 'fake-main-webhook-token';
const COPY_TOKEN = 'fake-copy-webhook-token';
const MAIN_PATH = `/api/webhooks/1/${MAIN_TOKEN}`;
const COPY_PATH = `/api/webhooks/2/${COPY_TOKEN}`;
const MESSAGE = `New tokens have been added to the staging Gateway routes and are missing from the tokenlist. Here's the GitHub issue to address: ${ISSUE_URL}`;

const MAIN_POST = {
  method: 'POST',
  path: MAIN_PATH,
  body: {
    content: `<@&${ROLE_ID}> ${MESSAGE}`,
    allowed_mentions: { roles: [ROLE_ID] },
  },
};
const COPY_POST = {
  method: 'POST',
  path: COPY_PATH,
  body: { content: MESSAGE, allowed_mentions: { parse: [] } },
};

type Recorded = { method: string; path: string; body: unknown };

let server: Server;
let baseUrl: string;
let routesFile: string;
let requests: Recorded[] = [];
let webhookStatus: Record<string, number> = {};

const mainUrl = () => `${baseUrl}${MAIN_PATH}`;
const copyUrl = () => `${baseUrl}${COPY_PATH}`;
const webhookPosts = () =>
  requests.filter((r) => r.path === MAIN_PATH || r.path === COPY_PATH);
const issuesOpened = () =>
  requests.filter(
    (r) => r.method === 'POST' && r.path === `/repos/${REPO}/issues`,
  ).length;

function assertNoWebhookUrls(output: string) {
  assert.ok(!output.includes(MAIN_TOKEN), `main webhook leaked:\n${output}`);
  assert.ok(!output.includes(COPY_TOKEN), `copy webhook leaked:\n${output}`);
}

// Settings from the caller's shell or CI must not reach the script.
const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(GITHUB_|DISCORD_|NEW_MONITORING_)/.test(key) &&
      key !== 'ROUTES_URL' &&
      key !== 'DRY_RUN',
  ),
);

function run(env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number | null; output: string }>(
    (resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', SCRIPT, '--routes-file', routesFile],
        {
          cwd: ROOT,
          env: {
            ...baseEnv,
            GITHUB_TOKEN: 'fake-github-token',
            GITHUB_REPOSITORY: REPO,
            GITHUB_API_URL: baseUrl,
            ...env,
          },
        },
      );
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr.on('data', (chunk) => {
        output += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, output }));
    },
  );
}

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staging-routes-test-'));
  routesFile = path.join(dir, 'routes.json');
  fs.writeFileSync(
    routesFile,
    JSON.stringify([
      {
        srcChain: 'test-chain',
        dstChain: 'test-chain',
        srcToken: '0x1111111111111111111111111111111111111111',
        dstToken: '0x2222222222222222222222222222222222222222',
      },
    ]),
  );

  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const { pathname } = new URL(req.url ?? '/', baseUrl);
      const method = req.method ?? '';
      requests.push({
        method,
        path: pathname,
        body: raw ? JSON.parse(raw) : undefined,
      });

      const send = (status: number, data?: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(data === undefined ? undefined : JSON.stringify(data));
      };

      if (pathname === MAIN_PATH || pathname === COPY_PATH) {
        const status = webhookStatus[pathname] ?? 204;
        // A failing webhook echoes its own URL, to check it gets scrubbed.
        if (status === 204) send(204);
        else send(status, { message: `rejected ${baseUrl}${pathname}` });
      } else if (method === 'GET' && pathname === `/repos/${REPO}/issues`) {
        send(200, []);
      } else if (method === 'POST' && pathname === `/repos/${REPO}/labels`) {
        send(201, {});
      } else if (method === 'POST' && pathname === `/repos/${REPO}/issues`) {
        send(201, { number: 7, html_url: ISSUE_URL });
      } else {
        send(404, { message: 'Not Found' });
      }
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(path.dirname(routesFile), { recursive: true, force: true });
});

beforeEach(() => {
  requests = [];
  webhookStatus = {};
});

describe('validate-staging-routes Discord alerts', () => {
  it('copies the alert to New Monitoring without a mention when set', async () => {
    const { code, output } = await run({
      DISCORD_WEBHOOK_URL: mainUrl(),
      DISCORD_ROLE_ID: ROLE_ID,
      NEW_MONITORING_DISCORD_WEBHOOK_URL: copyUrl(),
    });

    assert.equal(code, 0, output);
    assert.equal(issuesOpened(), 1);
    assert.deepEqual(webhookPosts(), [MAIN_POST, COPY_POST]);
    assert.match(output, /Sent Discord message copy to New Monitoring/);
    assertNoWebhookUrls(output);
  });

  it('sends no copy when NEW_MONITORING_DISCORD_WEBHOOK_URL is unset', async () => {
    const { code, output } = await run({
      DISCORD_WEBHOOK_URL: mainUrl(),
      DISCORD_ROLE_ID: ROLE_ID,
    });

    assert.equal(code, 0, output);
    assert.deepEqual(webhookPosts(), [MAIN_POST]);
    assertNoWebhookUrls(output);
  });

  it('sends no copy when DISCORD_WEBHOOK_URL is unset', async () => {
    const { code, output } = await run({
      DISCORD_ROLE_ID: ROLE_ID,
      NEW_MONITORING_DISCORD_WEBHOOK_URL: copyUrl(),
    });

    assert.equal(code, 0, output);
    assert.equal(issuesOpened(), 1);
    assert.deepEqual(webhookPosts(), []);
  });

  it('fails the run on a failed copy but keeps the main message and issue', async () => {
    webhookStatus[COPY_PATH] = 500;
    const { code, output } = await run({
      DISCORD_WEBHOOK_URL: mainUrl(),
      DISCORD_ROLE_ID: ROLE_ID,
      NEW_MONITORING_DISCORD_WEBHOOK_URL: copyUrl(),
    });

    assert.equal(code, 1, output);
    assert.equal(issuesOpened(), 1);
    assert.deepEqual(webhookPosts(), [MAIN_POST, COPY_POST]);
    assert.match(output, /Sent Discord message\n/);
    assert.match(
      output,
      /New Monitoring Discord webhook returned HTTP 500: .*rejected <webhook>/,
    );
    assertNoWebhookUrls(output);
  });

  it('still sends the copy when the main message fails', async () => {
    webhookStatus[MAIN_PATH] = 500;
    const { code, output } = await run({
      DISCORD_WEBHOOK_URL: mainUrl(),
      DISCORD_ROLE_ID: ROLE_ID,
      NEW_MONITORING_DISCORD_WEBHOOK_URL: copyUrl(),
    });

    assert.equal(code, 1, output);
    assert.deepEqual(webhookPosts(), [MAIN_POST, COPY_POST]);
    assert.match(output, /: Discord webhook returned HTTP 500/);
    assert.match(output, /Sent Discord message copy to New Monitoring/);
    assertNoWebhookUrls(output);
  });

  it('keeps the copy webhook URL out of a failed request error', async () => {
    const { code, output } = await run({
      DISCORD_WEBHOOK_URL: mainUrl(),
      DISCORD_ROLE_ID: ROLE_ID,
      // Not a parseable URL, so fetch() throws an error that echoes it.
      NEW_MONITORING_DISCORD_WEBHOOK_URL: `http://[${COPY_TOKEN}]/`,
    });

    assert.equal(code, 1, output);
    assert.deepEqual(webhookPosts(), [MAIN_POST]);
    assert.match(output, /New Monitoring Discord webhook request failed/);
    assertNoWebhookUrls(output);
  });
});
