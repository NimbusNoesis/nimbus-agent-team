import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Database } from '../src/db/database.js';
import { StateMachine } from '../src/state/machine.js';
import { MessageBus } from '../src/bus/message-bus.js';
import { MemoryStore } from '../src/memory/store.js';
import { startDashboard, parseFrameAncestors } from '../src/dashboard/server.js';

async function boot(env: Record<string, string | undefined>): Promise<string> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  try {
    const db = await Database.create();
    const port = await startDashboard(new StateMachine(db), new MessageBus(db), new MemoryStore(db));
    return `http://localhost:${port}`;
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
}

describe('parseFrameAncestors', () => {
  it('keeps loopback origins only', () => {
    expect(parseFrameAncestors('http://localhost:8501, http://127.0.0.1:8501 https://evil.example http://localhost.evil.example'))
      .toEqual(['http://localhost:8501', 'http://127.0.0.1:8501']);
  });
  it('returns nothing for unset or junk input', () => {
    expect(parseFrameAncestors(undefined)).toEqual([]);
    expect(parseFrameAncestors("'self' *")).toEqual([]);
  });
});

describe('Dashboard embedding', () => {
  let embedUrl: string;
  let defaultUrl: string;
  beforeAll(async () => {
    embedUrl = await boot({ DASHBOARD_FRAME_ANCESTORS: 'http://localhost:8501 https://evil.example', DASHBOARD_READONLY: undefined });
    defaultUrl = await boot({ DASHBOARD_FRAME_ANCESTORS: undefined, DASHBOARD_READONLY: undefined });
  });

  it('allows framing only by the configured loopback origins', async () => {
    const res = await fetch(`${embedUrl}/api/runs`);
    expect(res.headers.get('content-security-policy')).toMatch(/; frame-ancestors http:\/\/localhost:8501$/);
    expect(res.headers.get('x-frame-options')).toBeNull();
  });

  it('still denies framing by default', async () => {
    const res = await fetch(`${defaultUrl}/api/runs`);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).not.toContain('frame-ancestors');
    expect(await (await fetch(`${defaultUrl}/api/config`)).json()).toEqual({ readOnly: false });
  });
});

describe('Dashboard read-only mode', () => {
  let url: string;
  beforeAll(async () => {
    url = await boot({ DASHBOARD_READONLY: '1', DASHBOARD_FRAME_ANCESTORS: undefined });
  });
  afterAll(() => undefined);

  it('reports readOnly in /api/config', async () => {
    expect(await (await fetch(`${url}/api/config`)).json()).toEqual({ readOnly: true });
  });

  it('refuses mutations with 403 read_only', async () => {
    for (const path of ['/api/guidance', '/api/runs/00000000-0000-4000-8000-000000000000/control']) {
      const res = await fetch(`${url}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe('read_only');
    }
  });

  it('still serves reads', async () => {
    expect((await fetch(`${url}/api/runs`)).status).toBe(200);
  });
});
