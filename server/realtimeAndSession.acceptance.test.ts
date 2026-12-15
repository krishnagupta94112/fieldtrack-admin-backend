import test from 'node:test';
import assert from 'node:assert/strict';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const DEMO_PASSWORD = 'FieldTrack@2026';

interface ParsedSseMessage {
  event: string;
  id?: string;
  data: any;
}

class SseTestClient {
  private controller = new AbortController();
  public events: ParsedSseMessage[] = [];
  private listeners: Array<(msg: ParsedSseMessage) => void> = [];
  private closed = false;
  public status = 0;
  public contentType = '';

  async connect(path: string, headers: Record<string, string> = {}): Promise<void> {
    const res = await fetch(`${BASE_URL}${path}`, {
      headers,
      signal: this.controller.signal,
    });
    this.status = res.status;
    this.contentType = res.headers.get('content-type') || '';
    if (!res.ok || !res.body) {
      throw new Error(`SSE connect failed with HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    // Start background read loop
    void (async () => {
      let buffer = '';
      try {
        while (!this.closed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventName = 'message';
            let id: string | undefined;
            const dataLines: string[] = [];
            for (const line of lines) {
              if (!line || line.startsWith(':')) continue;
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('id:')) {
                id = line.slice(3).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length === 0) continue;
            const raw = dataLines.join('\n');
            let parsed: any = raw;
            try {
              parsed = JSON.parse(raw);
            } catch {
              // keep raw string
            }
            const msg: ParsedSseMessage = { event: eventName, id, data: parsed };
            this.events.push(msg);
            for (const cb of [...this.listeners]) {
              cb(msg);
            }
          }
        }
      } catch {
        // Expected on abort/close
      }
    })();

    // Wait for initial `connected` event
    await this.waitForEvent((m) => m.event === 'connected', 4000);
  }

  waitForEvent(
    predicate: (msg: ParsedSseMessage) => boolean,
    timeoutMs = 5000
  ): Promise<ParsedSseMessage> {
    const existing = this.events.find(predicate);
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners = this.listeners.filter((l) => l !== onEvent);
        reject(
          new Error(
            `Timed out after ${timeoutMs}ms waiting for SSE event. Received: ${JSON.stringify(
              this.events.map((e) => e.data?.type || e.event)
            )}`
          )
        );
      }, timeoutMs);

      const onEvent = (msg: ParsedSseMessage) => {
        if (predicate(msg)) {
          clearTimeout(timer);
          this.listeners = this.listeners.filter((l) => l !== onEvent);
          resolve(msg);
        }
      };
      this.listeners.push(onEvent);
    });
  }

  close(): void {
    this.closed = true;
    this.controller.abort();
  }
}

async function apiJson(
  path: string,
  options: {
    method?: string;
    token?: string;
    cookie?: string;
    body?: any;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; data: any; setCookie: string | null }> {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return {
    status: res.status,
    data,
    setCookie: res.headers.get('set-cookie'),
  };
}

function extractCookiePair(setCookieHeader: string | null, name = 'ft_session'): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const match = setCookieHeader.match(new RegExp(`(${name}=[^;]+)`));
  assert.ok(match, `Expected ${name} cookie in Set-Cookie: ${setCookieHeader}`);
  return match[1];
}

test('Cookie session persistence, CSRF guard, logout, and SSE stream auth security', async () => {
  // 1. Admin login sets HttpOnly ft_session cookie
  const loginRes = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  assert.equal(loginRes.status, 200);
  assert.ok(loginRes.data.token);
  assert.ok(loginRes.setCookie?.includes('ft_session='), 'Login must set ft_session cookie');
  assert.ok(loginRes.setCookie?.includes('HttpOnly'), 'Session cookie must be HttpOnly');
  const cookiePair = extractCookiePair(loginRes.setCookie);

  // 2. GET /api/auth/me works with cookie alone (no Authorization header)
  const meWithCookie = await apiJson('/api/auth/me', { cookie: cookiePair });
  assert.equal(meWithCookie.status, 200);
  assert.equal(meWithCookie.data.user.email, 'admin@fieldtrack.demo');

  // 3. CSRF guard blocks cookie-authenticated POST without X-Requested-With or same-host Origin
  const csrfBlocked = await apiJson('/api/events/ticket', {
    method: 'POST',
    cookie: cookiePair,
  });
  assert.equal(csrfBlocked.status, 403);

  // 4. CSRF guard allows cookie-authenticated POST with X-Requested-With: FieldTrack
  const ticketRes = await apiJson('/api/events/ticket', {
    method: 'POST',
    cookie: cookiePair,
    headers: { 'X-Requested-With': 'FieldTrack' },
  });
  assert.equal(ticketRes.status, 200);
  assert.ok(ticketRes.data.ticket);
  assert.equal(ticketRes.data.expiresInSeconds, 30);

  // 5. Rejects ?token= in URL query string
  const tokenInUrl = await fetch(
    `${BASE_URL}/api/events/stream?token=${encodeURIComponent(loginRes.data.token)}`
  );
  assert.equal(tokenInUrl.status, 400);
  const tokenInUrlBody = await tokenInUrl.json();
  assert.equal(tokenInUrlBody.code, 'TOKEN_IN_URL_FORBIDDEN');

  // 6. Single-use ticket connects once, then fails on reuse
  const ticketClient = new SseTestClient();
  await ticketClient.connect(`/api/events/stream?ticket=${encodeURIComponent(ticketRes.data.ticket)}`);
  assert.equal(ticketClient.status, 200);
  assert.ok(ticketClient.contentType.includes('text/event-stream'));
  ticketClient.close();

  const reusedTicket = await fetch(
    `${BASE_URL}/api/events/stream?ticket=${encodeURIComponent(ticketRes.data.ticket)}`
  );
  assert.equal(reusedTicket.status, 401);
  const reusedBody = await reusedTicket.json();
  assert.equal(reusedBody.code, 'INVALID_TICKET');

  // 7. Cookie-based SSE stream connects cleanly
  const cookieSse = new SseTestClient();
  await cookieSse.connect('/api/events/stream', { Cookie: cookiePair });
  assert.equal(cookieSse.status, 200);
  cookieSse.close();

  // 8. Logout clears cookie
  const logoutRes = await apiJson('/api/auth/logout', {
    method: 'POST',
    cookie: cookiePair,
    headers: { 'X-Requested-With': 'FieldTrack' },
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutRes.data.ok, true);
  assert.ok(logoutRes.setCookie?.includes('Max-Age=0'), 'Logout must expire ft_session cookie');
});

test('Test 1: Mobile -> Admin real-time customer creation, claim, and unassign', async () => {
  const adminLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token as string;

  const mobileLogin = await apiJson('/api/mobile/login', {
    method: 'POST',
    body: { identifier: 'arjun.field@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  assert.equal(mobileLogin.status, 200);
  const arjunToken = mobileLogin.data.token as string;

  const adminSse = new SseTestClient();
  const arjunSse = new SseTestClient();
  await Promise.all([
    adminSse.connect('/api/events/stream', { Authorization: `Bearer ${adminToken}` }),
    arjunSse.connect('/api/events/stream', { Authorization: `Bearer ${arjunToken}` }),
  ]);

  try {
    // 1. Mobile employee adds customer -> Admin SSE receives customer.created
    const uniqueName = `Realtime Shop ${Date.now()}`;
    const createRes = await apiJson('/api/mobile/customers', {
      method: 'POST',
      token: arjunToken,
      body: {
        name: uniqueName,
        phone: '+919876500111',
        address: 'Indiranagar 100ft Rd, Bengaluru',
        category: 'retail',
      },
    });
    assert.equal(createRes.status, 201);
    const createdId = createRes.data.customer._id;

    const createdEvt = await adminSse.waitForEvent(
      (m) => m.data?.type === 'customer.created' && m.data?.id === createdId
    );
    assert.equal(createdEvt.data.entity, 'customer');
    assert.equal(createdEvt.data.action, 'created');

    // 2. Admin creates unassigned customer -> Arjun claims it -> Admin receives customer.claimed
    const unassignedRes = await apiJson('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: `Unassigned Pool ${Date.now()}`,
        phone: '+919876500222',
        address: 'MG Road, Bengaluru',
        assignedUserId: null,
      },
    });
    assert.equal(unassignedRes.status, 201);
    const poolId = unassignedRes.data.customer._id;

    // Arjun receives unassigned customer.created too
    await arjunSse.waitForEvent(
      (m) => m.data?.type === 'customer.created' && m.data?.id === poolId
    );

    const claimRes = await apiJson(`/api/mobile/customers/${poolId}/claim`, {
      method: 'POST',
      token: arjunToken,
      body: {},
    });
    assert.equal(claimRes.status, 200);

    const claimedEvt = await adminSse.waitForEvent(
      (m) => m.data?.type === 'customer.claimed' && m.data?.id === poolId
    );
    assert.equal(claimedEvt.data.payload.assignedUserId, mobileLogin.data.user._id);

    // 3. Admin unassigns customer -> Both Admin & Arjun receive customer.unassigned
    const unassignRes = await apiJson(`/api/customers/${poolId}`, {
      method: 'PUT',
      token: adminToken,
      body: { assignedUserId: null },
    });
    assert.equal(unassignRes.status, 200);

    await Promise.all([
      adminSse.waitForEvent((m) => m.data?.type === 'customer.unassigned' && m.data?.id === poolId),
      arjunSse.waitForEvent((m) => m.data?.type === 'customer.unassigned' && m.data?.id === poolId),
    ]);
  } finally {
    adminSse.close();
    arjunSse.close();
  }
});

test('Test 2: Mobile -> Admin real-time attendance IN, visit check-in, and 10s throttled location', async () => {
  const adminLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  const adminToken = adminLogin.data.token as string;

  // Create a fresh employee in Company A so this test is repeatable and never alters Kabir's seeded absent state
  const uniq = String(Date.now()).slice(-7);
  const createUserRes = await apiJson('/api/users', {
    method: 'POST',
    token: adminToken,
    body: {
      name: `Realtime Runner ${uniq}`,
      email: `rt.runner.${uniq}@fieldtrack.demo`,
      phone: `+91987${uniq}`,
      password: DEMO_PASSWORD,
      role: 'employee',
      employeeCode: `RT-${uniq.slice(-4)}`,
      config: {
        attendanceMethod: 'non-restricted',
        trackingEnabled: true,
        workStartTime: '09:00',
        workEndTime: '18:00',
      },
    },
  });
  assert.equal(createUserRes.status, 201, `Create runner failed: ${JSON.stringify(createUserRes.data)}`);

  const runnerLogin = await apiJson('/api/mobile/login', {
    method: 'POST',
    body: { identifier: `rt.runner.${uniq}@fieldtrack.demo`, password: DEMO_PASSWORD },
  });
  assert.equal(runnerLogin.status, 200);
  const kabirToken = runnerLogin.data.token as string;
  const kabirId = runnerLogin.data.user._id as string;

  const adminSse = new SseTestClient();
  await adminSse.connect('/api/events/stream', { Authorization: `Bearer ${adminToken}` });

  try {
    // 1. Attendance IN -> admin receives attendance.in
    const inRes = await apiJson('/api/mobile/attendance/in', {
      method: 'POST',
      token: kabirToken,
      body: {
        planNote: 'Realtime acceptance test shift',
        time: new Date().toISOString(),
        location: { lat: 12.9698, lng: 77.75 },
      },
    });
    assert.ok(inRes.status === 200 || inRes.status === 201, `Expected 200/201, got ${inRes.status}: ${JSON.stringify(inRes.data)}`);

    await adminSse.waitForEvent(
      (m) => m.data?.type === 'attendance.in' && m.data?.payload?.userId === kabirId
    );

    // 2. Visit check-in -> admin receives visit.checkin
    const visitRes = await apiJson('/api/mobile/visits/checkin', {
      method: 'POST',
      token: kabirToken,
      body: {
        customerName: 'Realtime Test Client',
        eventType: 'service',
        notes: 'Equipment calibration',
        time: new Date().toISOString(),
        location: { lat: 12.9702, lng: 77.7512 },
      },
    });
    assert.equal(visitRes.status, 201, `Visit check-in failed: ${JSON.stringify(visitRes.data)}`);
    const visitId = visitRes.data.visit._id;

    await adminSse.waitForEvent(
      (m) => m.data?.type === 'visit.checkin' && m.data?.id === visitId
    );

    // 3. Two rapid location batches within 1s -> throttled to at most 1 location.updated per 10s
    const batch1 = await apiJson('/api/mobile/locations/batch', {
      method: 'POST',
      token: kabirToken,
      body: {
        points: [
          {
            clientPointId: `rt-pt-${Date.now()}-1`,
            latitude: 12.971,
            longitude: 77.752,
            accuracyMeters: 9,
            batteryLevel: 86,
            timestamp: new Date().toISOString(),
          },
        ],
      },
    });
    assert.equal(batch1.status, 200, `Location batch 1 failed: ${JSON.stringify(batch1.data)}`);

    await adminSse.waitForEvent(
      (m) => m.data?.type === 'location.updated' && m.data?.id === kabirId
    );

    // Second batch immediately after (within 10s throttle window)
    const batch2 = await apiJson('/api/mobile/locations/batch', {
      method: 'POST',
      token: kabirToken,
      body: {
        points: [
          {
            clientPointId: `rt-pt-${Date.now()}-2`,
            latitude: 12.972,
            longitude: 77.753,
            accuracyMeters: 8,
            batteryLevel: 85,
            timestamp: new Date().toISOString(),
          },
        ],
      },
    });
    assert.equal(batch2.status, 200);

    // Wait briefly and confirm only 1 location.updated was emitted for Kabir
    await new Promise((r) => setTimeout(r, 400));
    const kabirLocEvents = adminSse.events.filter(
      (m) => m.data?.type === 'location.updated' && m.data?.id === kabirId
    );
    assert.equal(
      kabirLocEvents.length,
      1,
      `Expected location.updated to be throttled to 1 within 10s, got ${kabirLocEvents.length}`
    );
  } finally {
    adminSse.close();
  }
});

test('Test 3: Admin -> Mobile real-time task assignment and leave approval', async () => {
  const adminLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  const adminToken = adminLogin.data.token as string;

  const arjunLogin = await apiJson('/api/mobile/login', {
    method: 'POST',
    body: { identifier: 'arjun.field@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  const arjunToken = arjunLogin.data.token as string;
  const arjunId = arjunLogin.data.user._id as string;

  const arjunSse = new SseTestClient();
  await arjunSse.connect('/api/events/stream', { Authorization: `Bearer ${arjunToken}` });

  try {
    // 1. Admin creates task assigned to Arjun -> Arjun SSE receives task.created
    const taskRes = await apiJson('/api/tasks', {
      method: 'POST',
      token: adminToken,
      body: {
        title: `Realtime Task ${Date.now()}`,
        description: 'Deliver demo kit immediately',
        assignedTo: arjunId,
        priority: 'high',
        taskType: 'visit',
        dueDate: '2026-12-16',
        dueTime: '17:00',
      },
    });
    assert.equal(taskRes.status, 201, `Create task failed: ${JSON.stringify(taskRes.data)}`);
    const taskId = taskRes.data.task?._id ?? taskRes.data.tasks?.[0]?._id;
    assert.ok(taskId, 'Expected created task id');

    const taskEvt = await arjunSse.waitForEvent(
      (m) => m.data?.type === 'task.created' && m.data?.id === taskId
    );
    assert.equal(taskEvt.data.payload.assignedTo, arjunId);

    // 2. Arjun applies for leave -> Admin approves -> Arjun SSE receives leave.approved
    const typesRes = await apiJson('/api/mobile/leave/balance', { token: arjunToken });
    assert.equal(typesRes.status, 200);
    const casualType = typesRes.data.data.find((b: any) => b.available > 0);
    assert.ok(casualType, 'Expected an available leave balance for Arjun');

    const applyRes = await apiJson('/api/mobile/leave/apply', {
      method: 'POST',
      token: arjunToken,
      body: {
        leaveTypeId: casualType.leaveTypeId,
        fromDate: '2026-12-28',
        toDate: '2026-12-28',
        reason: 'Realtime approval check',
      },
    });
    assert.equal(applyRes.status, 201);
    const leaveId = applyRes.data.request._id;

    const approveRes = await apiJson(`/api/leave/requests/${leaveId}/approve`, {
      method: 'POST',
      token: adminToken,
      body: { note: 'Approved live' },
    });
    assert.equal(approveRes.status, 200);

    const leaveEvt = await arjunSse.waitForEvent(
      (m) => m.data?.type === 'leave.approved' && m.data?.id === leaveId
    );
    assert.equal(leaveEvt.data.payload.status, 'approved');
  } finally {
    arjunSse.close();
  }
});

test('Test 4: Strict multi-tenant company isolation and manager subtree scoping on SSE', async () => {
  // Company A logins
  const adminALogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'admin@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  const adminAToken = adminALogin.data.token as string;

  const priyaLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'priya.manager@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  const priyaToken = priyaLogin.data.token as string;

  const vikramLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'vikram.manager@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  const vikramToken = vikramLogin.data.token as string;

  // Rohan reports to Vikram (NOT Priya)
  const rohanLogin = await apiJson('/api/mobile/login', {
    method: 'POST',
    body: { identifier: 'rohan.field@fieldtrack.demo', password: DEMO_PASSWORD },
  });
  const rohanToken = rohanLogin.data.token as string;
  const rohanId = rohanLogin.data.user._id as string;

  // Register Company B
  const uniqueEmailB = `admin.companyb.${Date.now()}@example.com`;
  const companyBReg = await apiJson('/api/auth/register-company', {
    method: 'POST',
    body: {
      companyName: `Isolation Corp ${Date.now()}`,
      adminName: 'Company B Admin',
      email: uniqueEmailB,
      phone: `+9199${String(Date.now()).slice(-8)}`,
      password: DEMO_PASSWORD,
    },
  });
  assert.equal(companyBReg.status, 201);
  const adminBToken = companyBReg.data.token as string;

  const companyBSse = new SseTestClient();
  const priyaSse = new SseTestClient();
  const vikramSse = new SseTestClient();

  await Promise.all([
    companyBSse.connect('/api/events/stream', { Authorization: `Bearer ${adminBToken}` }),
    priyaSse.connect('/api/events/stream', { Authorization: `Bearer ${priyaToken}` }),
    vikramSse.connect('/api/events/stream', { Authorization: `Bearer ${vikramToken}` }),
  ]);

  try {
    // 1. Company A creates a task assigned to Rohan (under Vikram) & Rohan creates a customer
    const taskRes = await apiJson('/api/tasks', {
      method: 'POST',
      token: adminAToken,
      body: {
        title: `Vikram Subtree Task ${Date.now()}`,
        assignedTo: rohanId,
        priority: 'medium',
        taskType: 'service',
        dueDate: '2026-12-16',
        dueTime: '17:00',
      },
    });
    assert.equal(taskRes.status, 201, `Create subtree task failed: ${JSON.stringify(taskRes.data)}`);
    const taskId = taskRes.data.task?._id ?? taskRes.data.tasks?.[0]?._id;
    assert.ok(taskId, 'Expected created subtree task id');

    const custRes = await apiJson('/api/mobile/customers', {
      method: 'POST',
      token: rohanToken,
      body: {
        name: `Rohan Assigned Customer ${Date.now()}`,
        phone: '+919876500333',
        address: 'Whitefield Main Rd',
      },
    });
    assert.equal(custRes.status, 201);
    const custId = custRes.data.customer._id;

    // Vikram (Rohan's manager) MUST receive both events
    await Promise.all([
      vikramSse.waitForEvent((m) => m.data?.type === 'task.created' && m.data?.id === taskId),
      vikramSse.waitForEvent((m) => m.data?.type === 'customer.created' && m.data?.id === custId),
    ]);

    // Give a brief window for any unintended cross-company or cross-subtree leaks
    await new Promise((r) => setTimeout(r, 400));

    // Company B MUST receive ZERO non-connected events
    const companyBDomainEvents = companyBSse.events.filter((m) => m.event !== 'connected');
    assert.equal(
      companyBDomainEvents.length,
      0,
      `Company B leaked events: ${JSON.stringify(companyBDomainEvents)}`
    );

    // Priya (peer manager) MUST NOT receive Rohan's task or Rohan's assigned customer
    const priyaLeaked = priyaSse.events.filter(
      (m) => m.data?.id === taskId || m.data?.id === custId
    );
    assert.equal(
      priyaLeaked.length,
      0,
      `Peer manager Priya leaked Vikram-subtree events: ${JSON.stringify(priyaLeaked)}`
    );
  } finally {
    companyBSse.close();
    priyaSse.close();
    vikramSse.close();
  }
});
