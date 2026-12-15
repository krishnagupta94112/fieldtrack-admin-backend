import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

// Minimal valid 1x1 PNG
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

async function api<T = Record<string, unknown>>(
  endpoint: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // non-json response
  }
  return { status: res.status, data: data as T };
}

test('Mobile & Admin login accept email and all 4 normalized phone formats; duplicate phone returns 409', async () => {
  // Admin seeded phone is +919800000001, email admin@fieldtrack.demo
  const adminFormats = [
    'admin@fieldtrack.demo',
    '9800000001',
    '+919800000001',
    '+91 98000-00001',
    '09800000001',
  ];
  let adminToken = '';
  for (const identifier of adminFormats) {
    const res = await api<{ token?: string; user?: { email: string } }>('/api/auth/login', {
      method: 'POST',
      body: { identifier, password: 'FieldTrack@2026' },
    });
    assert.equal(res.status, 200, `Admin login failed for "${identifier}": ${JSON.stringify(res.data)}`);
    assert.ok(res.data.token);
    adminToken = res.data.token!;
  }

  // Mobile employee seeded phone is +919800000011, email arjun.field@fieldtrack.demo
  const mobileFormats = [
    'arjun.field@fieldtrack.demo',
    '9800000011',
    '+919800000011',
    '+91 98000-00011',
    '09800000011',
  ];
  for (const identifier of mobileFormats) {
    const res = await api<{ token?: string; user?: { phone: string } }>('/api/mobile/login', {
      method: 'POST',
      body: { identifier, password: 'FieldTrack@2026' },
    });
    assert.equal(res.status, 200, `Mobile login failed for "${identifier}": ${JSON.stringify(res.data)}`);
    assert.ok(res.data.token);
  }

  // Duplicate mobile in alternate format must return 409
  const dup = await api<{ error?: string }>('/api/users', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Duplicate Phone Test',
      phone: '09800000011',
      password: 'FieldTrack@2026',
      role: 'employee',
    },
  });
  assert.equal(dup.status, 409, `Expected 409 duplicate mobile, got ${dup.status}: ${JSON.stringify(dup.data)}`);
});

test('Customers: mobile add -> admin sync, unassigned visibility, concurrent atomic claim, and admin reassign/unassign', async () => {
  const adminLogin = await api<{ token: string; user: { _id: string; companyId: string } }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: { identifier: 'admin@fieldtrack.demo', password: 'FieldTrack@2026' },
    }
  );
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;
  const realCompanyId = adminLogin.data.user.companyId;

  const empALogin = await api<{ token: string; user: { _id: string; name: string } }>(
    '/api/mobile/login',
    {
      method: 'POST',
      body: { identifier: '9800000011', password: 'FieldTrack@2026' }, // Arjun
    }
  );
  const empBLogin = await api<{ token: string; user: { _id: string; name: string } }>(
    '/api/mobile/login',
    {
      method: 'POST',
      body: { identifier: '9800000012', password: 'FieldTrack@2026' }, // Sneha
    }
  );
  assert.equal(empALogin.status, 200);
  assert.equal(empBLogin.status, 200);

  const empAToken = empALogin.data.token;
  const empBToken = empBLogin.data.token;
  const empAId = empALogin.data.user._id;
  const empBId = empBLogin.data.user._id;

  const createdIds: string[] = [];

  try {
    // 5a. Mobile user adds customer (even with spoofed companyId in payload) -> scoped to JWT & immediately visible in admin
    const mobAdd = await api<{
      customer: {
        _id: string;
        companyId: string;
        name: string;
        assignedTo: string | null;
        assignedUserId: string | null;
        unassigned: boolean;
        assignmentStatus: string;
      };
    }>('/api/mobile/customers', {
      method: 'POST',
      token: empAToken,
      body: {
        companyId: 'spoofed_company_id_should_be_ignored',
        name: 'Mobile Synced Pharmacy',
        contactPerson: 'Kiran Rao',
        phone: '+919845112233',
        address: '42 Koramangala 4th Block, Bengaluru',
        latitude: 12.9352,
        longitude: 77.6245,
        radiusMeters: 120,
      },
    });
    assert.equal(mobAdd.status, 201, `Mobile customer add failed: ${JSON.stringify(mobAdd.data)}`);
    const mobCust = mobAdd.data.customer;
    createdIds.push(mobCust._id);
    assert.equal(mobCust.companyId, realCompanyId, 'Must scope strictly by JWT companyId');
    assert.equal(mobCust.assignedTo, empAId);
    assert.equal(mobCust.assignedUserId, empAId);
    assert.equal(mobCust.unassigned, false);
    assert.equal(mobCust.assignmentStatus, 'assigned');

    // Immediately visible in Admin list
    const adminList = await api<{ data: Array<{ _id: string; name: string }> }>('/api/customers', {
      token: adminToken,
    });
    assert.equal(adminList.status, 200);
    assert.ok(
      adminList.data.data.some((c) => c._id === mobCust._id),
      'Mobile-added customer must appear in Admin Customers immediately'
    );

    // Employee A sees it; Employee B does NOT see Employee A's assigned customer
    const empAList1 = await api<{ data: Array<{ _id: string }> }>('/api/mobile/customers', {
      token: empAToken,
    });
    const empBList1 = await api<{ data: Array<{ _id: string }> }>('/api/mobile/customers', {
      token: empBToken,
    });
    assert.ok(empAList1.data.data.some((c) => c._id === mobCust._id));
    assert.ok(
      !empBList1.data.data.some((c) => c._id === mobCust._id),
      'Employee B must not see customer assigned to Employee A'
    );

    // 5b. Admin creates an UNASSIGNED customer -> appears in ALL company users' mobile lists marked unassigned
    const adminUnassigned = await api<{
      customer: {
        _id: string;
        assignedTo: string | null;
        assignedUserId: string | null;
        unassigned: boolean;
        assignmentStatus: string;
      };
    }>('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Open Pool Supermart',
        contactPerson: 'Suresh Menon',
        phone: '+919845445566',
        address: '100 Feet Road Indiranagar, Bengaluru',
        latitude: 12.9784,
        longitude: 77.6408,
        radiusMeters: 150,
        assignedTo: null,
      },
    });
    assert.equal(adminUnassigned.status, 201);
    const poolCust = adminUnassigned.data.customer;
    createdIds.push(poolCust._id);
    assert.equal(poolCust.assignedTo, null);
    assert.equal(poolCust.assignedUserId, null);
    assert.equal(poolCust.unassigned, true);
    assert.equal(poolCust.assignmentStatus, 'unassigned');

    const [empAList2, empBList2] = await Promise.all([
      api<{
        data: Array<{
          _id: string;
          assignedUserId: string | null;
          unassigned: boolean;
          assignmentStatus: string;
        }>;
      }>('/api/mobile/customers', { token: empAToken }),
      api<{
        data: Array<{
          _id: string;
          assignedUserId: string | null;
          unassigned: boolean;
          assignmentStatus: string;
        }>;
      }>('/api/mobile/customers', { token: empBToken }),
    ]);

    const seenByA = empAList2.data.data.find((c) => c._id === poolCust._id);
    const seenByB = empBList2.data.data.find((c) => c._id === poolCust._id);
    assert.ok(seenByA && seenByA.unassigned === true && seenByA.assignedUserId === null);
    assert.ok(seenByB && seenByB.unassigned === true && seenByB.assignedUserId === null);

    // Simultaneous atomic claim by Employee A & Employee B -> 1x 200, 1x 409 ALREADY_ASSIGNED
    const [claimA, claimB] = await Promise.all([
      api<{ customer?: { assignedTo: string; unassigned: boolean }; code?: string }>(
        `/api/mobile/customers/${poolCust._id}/claim`,
        { method: 'POST', token: empAToken }
      ),
      api<{ customer?: { assignedTo: string; unassigned: boolean }; code?: string }>(
        `/api/mobile/customers/${poolCust._id}/claim`,
        { method: 'POST', token: empBToken }
      ),
    ]);

    const statuses = [claimA.status, claimB.status].sort((a, b) => a - b);
    assert.deepEqual(
      statuses,
      [200, 409],
      `Expected exactly one 200 and one 409 on concurrent claim, got A=${claimA.status}, B=${claimB.status}`
    );

    const winnerId = claimA.status === 200 ? empAId : empBId;
    const winnerToken = claimA.status === 200 ? empAToken : empBToken;
    const loserId = claimA.status === 200 ? empBId : empAId;
    const loserToken = claimA.status === 200 ? empBToken : empAToken;
    const loserRes = claimA.status === 200 ? claimB : claimA;
    assert.equal(loserRes.data.code, 'ALREADY_ASSIGNED');

    // After claim: disappears from loser's mobile list, stays in winner's list as assigned
    const [winnerList, loserList] = await Promise.all([
      api<{ data: Array<{ _id: string; unassigned: boolean; assignedUserId: string | null }> }>(
        '/api/mobile/customers',
        { token: winnerToken }
      ),
      api<{ data: Array<{ _id: string }> }>('/api/mobile/customers', { token: loserToken }),
    ]);

    const winnerItem = winnerList.data.data.find((c) => c._id === poolCust._id);
    assert.ok(winnerItem && winnerItem.unassigned === false && winnerItem.assignedUserId === winnerId);
    assert.ok(
      !loserList.data.data.some((c) => c._id === poolCust._id),
      'Claimed customer must disappear from other users mobile lists'
    );

    // 5c. Admin reassigns customer to loser -> reflects on next fetch
    const reassignRes = await api<{ customer: { assignedTo: string; unassigned: boolean } }>(
      `/api/customers/${poolCust._id}`,
      {
        method: 'PUT',
        token: adminToken,
        body: { assignedTo: loserId },
      }
    );
    assert.equal(reassignRes.status, 200);
    assert.equal(reassignRes.data.customer.assignedTo, loserId);

    const [winnerAfterReassign, loserAfterReassign] = await Promise.all([
      api<{ data: Array<{ _id: string }> }>('/api/mobile/customers', { token: winnerToken }),
      api<{ data: Array<{ _id: string; assignedUserId: string | null }> }>('/api/mobile/customers', {
        token: loserToken,
      }),
    ]);
    assert.ok(!winnerAfterReassign.data.data.some((c) => c._id === poolCust._id));
    assert.ok(
      loserAfterReassign.data.data.some(
        (c) => c._id === poolCust._id && c.assignedUserId === loserId
      )
    );

    // Admin unassigns customer -> reappears in BOTH users' lists marked unassigned
    const unassignRes = await api<{ customer: { assignedTo: string | null; unassigned: boolean } }>(
      `/api/customers/${poolCust._id}`,
      {
        method: 'PUT',
        token: adminToken,
        body: { assignedTo: null },
      }
    );
    assert.equal(unassignRes.status, 200);
    assert.equal(unassignRes.data.customer.assignedTo, null);
    assert.equal(unassignRes.data.customer.unassigned, true);

    const [winnerAfterUnassign, loserAfterUnassign] = await Promise.all([
      api<{ data: Array<{ _id: string; unassigned: boolean }> }>('/api/mobile/customers', {
        token: winnerToken,
      }),
      api<{ data: Array<{ _id: string; unassigned: boolean }> }>('/api/mobile/customers', {
        token: loserToken,
      }),
    ]);
    assert.ok(winnerAfterUnassign.data.data.some((c) => c._id === poolCust._id && c.unassigned));
    assert.ok(loserAfterUnassign.data.data.some((c) => c._id === poolCust._id && c.unassigned));
  } finally {
    for (const id of createdIds) {
      await api(`/api/customers/${id}`, { method: 'DELETE', token: adminToken });
    }
  }
});

test('Photo upload size guard: normal upload stores under uploads/ URL only, oversized (>5MB) returns 413 FILE_TOO_LARGE', async () => {
  // Login as Arjun (mobile employee)
  const empLogin = await api<{ token: string }>('/api/mobile/login', {
    method: 'POST',
    body: { identifier: 'arjun.field@fieldtrack.demo', password: 'FieldTrack@2026' },
  });
  assert.equal(empLogin.status, 200);
  const token = empLogin.data.token;

  // Ensure a task exists or check in a visit to test checkout upload
  const checkinRes = await api<{ visit?: { _id: string }; error?: string }>(
    '/api/mobile/visits/checkin',
    {
      method: 'POST',
      token,
      body: {
        customerName: 'Upload Guard Test Clinic',
        time: '2026-12-15T16:10:00+05:30',
        location: { lat: 12.9716, lng: 77.5946 },
      },
    }
  );
  assert.equal(checkinRes.status, 201, `Visit checkin failed: ${JSON.stringify(checkinRes.data)}`);
  const visitId = checkinRes.data.visit!._id;

  // 1) Oversized >5MB upload -> 413 FILE_TOO_LARGE
  const oversizedBuf = Buffer.alloc(5 * 1024 * 1024 + 512 * 1024, 0x41);
  TINY_PNG.copy(oversizedBuf, 0);
  const bigForm = new FormData();
  bigForm.append('eventType', 'visit');
  bigForm.append('peopleMetCount', '1');
  bigForm.append('notes', 'Oversized photo test');
  bigForm.append('photo', new Blob([oversizedBuf], { type: 'image/png' }), 'huge.png');

  const bigRes = await api<{ error?: string; code?: string; maxSizeBytes?: number }>(
    `/api/mobile/visits/${visitId}/checkout`,
    {
      method: 'POST',
      token,
      body: bigForm,
    }
  );
  assert.equal(
    bigRes.status,
    413,
    `Expected 413 for >5MB photo upload, got ${bigRes.status}: ${JSON.stringify(bigRes.data)}`
  );
  assert.equal(bigRes.data.code, 'FILE_TOO_LARGE');
  assert.ok(typeof bigRes.data.maxSizeBytes === 'number' && bigRes.data.maxSizeBytes > 0);

  // 2) Normal-sized PNG upload -> 200, stored on disk under uploads/, URL path saved in DB
  const okForm = new FormData();
  okForm.append('eventType', 'visit');
  okForm.append('peopleMetCount', '1');
  okForm.append('notes', 'Normal photo test');
  okForm.append('time', '2026-12-15T16:25:00+05:30');
  okForm.append('photo', new Blob([TINY_PNG], { type: 'image/png' }), 'proof.png');

  const okRes = await api<{ visit?: { photoUrl?: string | null } }>(
    `/api/mobile/visits/${visitId}/checkout`,
    {
      method: 'POST',
      token,
      body: okForm,
    }
  );
  assert.equal(okRes.status, 200, `Normal photo checkout failed: ${JSON.stringify(okRes.data)}`);
  const photoUrl = okRes.data.visit?.photoUrl ?? '';
  assert.ok(photoUrl.startsWith('/uploads/'), `Expected /uploads/ path, got "${photoUrl}"`);
  assert.ok(!photoUrl.startsWith('data:'), 'Must not store base64 binary in DB');

  const diskPath = path.resolve(process.cwd(), photoUrl.replace(/^\//, ''));
  assert.ok(fs.existsSync(diskPath), `Expected uploaded file to exist on disk at ${diskPath}`);
});
