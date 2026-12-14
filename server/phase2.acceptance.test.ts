import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

// Minimal valid 1x1 PNG buffer for real photo & signature upload verification
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG = Buffer.from(TINY_PNG_BASE64, 'base64');

async function api<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    formData?: FormData;
  } = {}
): Promise<{ status: number; data: T; text: string }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let reqBody: BodyInit | undefined;
  if (options.formData) {
    reqBody = options.formData;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    reqBody = JSON.stringify(options.body);
  }
  const res = await fetch(`${BASE}${path}`, {
    method: options.method || (reqBody ? 'POST' : 'GET'),
    headers,
    body: reqBody,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T, text };
}

test('FieldTrack Phase 2 — Full 10-Point Acceptance Suite against live server', async (t) => {
  let adminToken = '';
  let managerPriyaToken = '';
  let employeeArjunToken = '';
  let arjunId = '';
  let priyaId = '';
  let rohanId = '';
  let todayDate = '';

  let compBAdminToken = '';
  let createdTaskId = '';
  let createdCustomerId = '';
  let createdFormId = '';
  let casualLeaveTypeId = '';

  await t.test('Setup: Login seeded Admin, Manager Priya, and Employee Arjun', async () => {
    const adminLogin = await api<{ token: string }>('/api/auth/login', {
      body: { email: 'admin@fieldtrack.demo', password: 'FieldTrack@2026' },
    });
    assert.equal(adminLogin.status, 200);
    adminToken = adminLogin.data.token;

    const priyaLogin = await api<{ token: string; user: { _id: string } }>('/api/auth/login', {
      body: { email: 'priya.manager@fieldtrack.demo', password: 'FieldTrack@2026' },
    });
    assert.equal(priyaLogin.status, 200, `Priya login failed: ${priyaLogin.text}`);
    managerPriyaToken = priyaLogin.data.token;
    priyaId = priyaLogin.data.user._id;

    const arjunLogin = await api<{ token: string; user: { _id: string } }>('/api/mobile/login', {
      body: {
        phone: 'arjun.field@fieldtrack.demo',
        password: 'FieldTrack@2026',
        deviceId: 'AND-ARJUN-01',
      },
    });
    assert.equal(arjunLogin.status, 200, `Arjun login failed: ${arjunLogin.text}`);
    employeeArjunToken = arjunLogin.data.token;
    arjunId = arjunLogin.data.user._id;

    const dash = await api<{
      date: string;
      phase2: {
        tasks: { total: number };
        leavePendingApprovals: number;
        reimbursementPending: { count: number };
      };
    }>('/api/dashboard', { token: adminToken });
    assert.equal(dash.status, 200);
    todayDate = dash.data.date;
    assert.ok(dash.data.phase2.tasks.total >= 5, 'Expected seeded Phase 2 tasks on dashboard');

    const users = await api<{ data: Array<{ _id: string; email: string }> }>('/api/users?limit=50', {
      token: adminToken,
    });
    rohanId = users.data.data.find((u) => u.email === 'rohan.field@fieldtrack.demo')?._id ?? '';
    assert.ok(rohanId, 'Expected seeded Rohan user');
  });

  await t.test(
    '1. Tasks: Admin creates repeating task -> employee sees, starts & completes with photo -> next occurrence auto-created',
    async () => {
      const createRes = await api<{ task?: { _id: string }; tasks?: Array<{ _id: string }> }>(
        '/api/tasks',
        {
          token: adminToken,
          body: {
            title: 'Weekly Generator Audit',
            description: 'Inspect backup diesel generator and upload meter photo',
            taskType: 'service',
            assignedTo: arjunId,
            dueDate: todayDate,
            dueTime: '15:30',
            repeat: 'weekly',
            priority: 'high',
          },
        }
      );
      assert.equal(createRes.status, 201, `Task create failed: ${createRes.text}`);
      createdTaskId = createRes.data.task?._id || createRes.data.tasks?.[0]?._id || '';
      assert.ok(createdTaskId, 'Created task ID must be returned');

      // Employee sees it on mobile API
      const mobileTasks = await api<{ data: Array<{ _id: string; title: string }> }>(
        '/api/mobile/tasks',
        { token: employeeArjunToken }
      );
      assert.equal(mobileTasks.status, 200);
      assert.ok(
        mobileTasks.data.data.some((tk) => tk._id === createdTaskId),
        'Employee should see assigned task on /api/mobile/tasks'
      );

      // Start task
      const startRes = await api<{ task: { status: string } }>(
        `/api/mobile/tasks/${createdTaskId}/start`,
        { method: 'POST', token: employeeArjunToken, body: {} }
      );
      assert.equal(startRes.status, 200);
      assert.equal(startRes.data.task.status, 'in-progress');

      // Complete task with photo proof
      const form = new FormData();
      form.append('note', 'Oil level & battery voltage normal');
      form.append('latitude', '12.9716');
      form.append('longitude', '77.5946');
      form.append('photo', new Blob([TINY_PNG], { type: 'image/png' }), 'meter.png');

      const completeRes = await api<{
        task: { status: string; completionPhotoUrl: string | null };
        nextOccurrence: { _id: string; dueDate: string; status: string } | null;
      }>(`/api/mobile/tasks/${createdTaskId}/complete`, {
        method: 'POST',
        token: employeeArjunToken,
        formData: form,
      });
      assert.equal(completeRes.status, 200, `Complete task failed: ${completeRes.text}`);
      assert.equal(completeRes.data.task.status, 'completed');
      assert.ok(completeRes.data.task.completionPhotoUrl, 'Photo URL should be stored');
      assert.ok(completeRes.data.nextOccurrence, 'Repeating weekly task must spawn next occurrence');
      assert.equal(completeRes.data.nextOccurrence.status, 'pending');
      assert.notEqual(completeRes.data.nextOccurrence.dueDate, todayDate);
    }
  );

  await t.test(
    '2. Customers & Geofence Flag: Outside-radius check-in sets geofenceFlagged=true & notifies manager; checkout updates visits',
    async () => {
      const code = `GEO-${Date.now().toString().slice(-5)}`;
      const custRes = await api<{ customer: { _id: string; code: string } }>('/api/customers', {
        token: adminToken,
        body: {
          name: 'Orion Logistics Hub',
          code,
          contactPerson: 'Suresh Nair',
          phone: '+919845099881',
          email: 'suresh@orion.test',
          address: 'Whitefield Main Rd, Bengaluru',
          latitude: 12.9698,
          longitude: 77.7499,
          radiusMeters: 100,
          assignedTo: arjunId,
          tags: ['vip'],
        },
      });
      assert.equal(custRes.status, 201, `Customer create failed: ${custRes.text}`);
      createdCustomerId = custRes.data.customer._id;

      // Arjun checks in ~15km away from Orion Logistics Hub
      const checkinForm = new FormData();
      checkinForm.append('customerId', createdCustomerId);
      checkinForm.append('customerName', 'Orion Logistics Hub');
      checkinForm.append('lat', '12.9716');
      checkinForm.append('lng', '77.5946');
      checkinForm.append('eventType', 'visit');
      checkinForm.append('notes', 'Outside geofence test check-in');

      const checkinRes = await api<{
        visit: { _id: string; geofenceFlagged?: boolean; geofenceDistanceMeters?: number };
      }>('/api/mobile/visits/checkin', {
        method: 'POST',
        token: employeeArjunToken,
        formData: checkinForm,
      });
      assert.equal(checkinRes.status, 201, `Checkin failed: ${checkinRes.text}`);
      assert.equal(
        checkinRes.data.visit.geofenceFlagged,
        true,
        'Visit outside customer radius must be flagged geofenceFlagged=true'
      );
      assert.ok(
        (checkinRes.data.visit.geofenceDistanceMeters ?? 0) > 1000,
        'Expected geofenceDistanceMeters > 1000m'
      );

      // Verify Manager Priya received visit-geofence-flag notification
      const priyaNotifs = await api<{
        data: Array<{ type: string; relatedId: string | null }>;
      }>('/api/notifications', { token: managerPriyaToken });
      assert.equal(priyaNotifs.status, 200);
      assert.ok(
        priyaNotifs.data.data.some(
          (n) => n.type === 'visit-geofence-flag' && n.relatedId === checkinRes.data.visit._id
        ),
        'Manager must be notified on geofence-flagged visit'
      );

      // Checkout and confirm customer totalVisits & lastVisitAt updated
      const checkoutRes = await api(`/api/mobile/visits/${checkinRes.data.visit._id}/checkout`, {
        method: 'POST',
        token: employeeArjunToken,
        body: {
          location: { lat: 12.9716, lng: 77.5946 },
          notes: 'Wrapped up visit',
        },
      });
      assert.equal(checkoutRes.status, 200, `Checkout failed: ${checkoutRes.text}`);

      const custDetail = await api<{
        customer: { totalVisits: number; lastVisitAt: string | null };
      }>(`/api/customers/${createdCustomerId}`, { token: adminToken });
      assert.equal(custDetail.status, 200);
      assert.equal(custDetail.data.customer.totalVisits, 1);
      assert.ok(custDetail.data.customer.lastVisitAt);
    }
  );

  await t.test(
    '3. Customer CSV Import (1 valid + 1 invalid row -> partial import + row error) & CSV Export',
    async () => {
      const validCode = `CSV-${Date.now().toString().slice(-5)}`;
      const csvText = [
        'name,code,contactPerson,phone,email,address,latitude,longitude,radiusMeters',
        `Delta Retail Mart,${validCode},Anita Rao,+919845001122,anita@delta.test,HSR Layout,12.9116,77.6473,200`,
        `,BADROW,No Name,+919845001133,bad@delta.test,Broken Row,12.91,77.64,200`,
      ].join('\n');

      const importRes = await api<{
        importedCount: number;
        errorCount: number;
        errors: Array<{ rowNumber: number; error: string }>;
      }>('/api/customers/import-csv', {
        token: adminToken,
        body: { csvText },
      });
      assert.equal(importRes.status, 201, `Import CSV failed: ${importRes.text}`);
      assert.equal(importRes.data.importedCount, 1);
      assert.equal(importRes.data.errorCount, 1);
      assert.equal(importRes.data.errors[0].rowNumber, 3);

      const exportRes = await api<string>('/api/customers/export.csv', { token: adminToken });
      assert.equal(exportRes.status, 200);
      assert.ok(exportRes.text.includes(validCode), 'Exported CSV must include imported customer');
    }
  );

  await t.test(
    '4 & 5. Leave: Excess balance blocked; valid leave approved by manager updates AttendanceDay & Monthly Report shows L',
    async () => {
      const typesRes = await api<{ data: Array<{ _id: string; code: string }> }>(
        '/api/leave/types',
        { token: adminToken }
      );
      assert.equal(typesRes.status, 200);
      const casual = typesRes.data.data.find((lt) => lt.code === 'CL') ?? typesRes.data.data[0];
      casualLeaveTypeId = casual._id;

      // 5. Apply for 30 days (exceeds 12 annual quota) -> must be blocked with 400
      const excessRes = await api<{ error: string; code?: string }>('/api/mobile/leave/apply', {
        token: employeeArjunToken,
        body: {
          leaveTypeId: casualLeaveTypeId,
          kind: 'leave',
          fromDate: '2026-12-01',
          toDate: '2026-12-30',
          reason: 'Way too long vacation',
        },
      });
      assert.equal(excessRes.status, 400, `Expected 400 for excess leave, got ${excessRes.status}`);
      assert.match(
        `${excessRes.data.code || ''} ${excessRes.data.error || ''}`,
        /INSUFFICIENT|balance|exceeds/i
      );

      // 4. Apply for 1 valid leave day in current month (e.g., 28th of current month)
      const [yr, mo] = todayDate.split('-');
      const leaveDate = `${yr}-${mo}-28`;
      const applyRes = await api<{ request: { _id: string; status: string } }>(
        '/api/mobile/leave/apply',
        {
          token: employeeArjunToken,
          body: {
            leaveTypeId: casualLeaveTypeId,
            kind: 'leave',
            fromDate: leaveDate,
            toDate: leaveDate,
            reason: 'Family appointment',
          },
        }
      );
      assert.equal(applyRes.status, 201, `Leave apply failed: ${applyRes.text}`);

      // Manager Priya approves Arjun's leave
      const approveRes = await api<{ request: { status: string } }>(
        `/api/leave/requests/${applyRes.data.request._id}/approve`,
        {
          token: managerPriyaToken,
          body: { decisionNote: 'Approved for family appointment' },
        }
      );
      assert.equal(approveRes.status, 200, `Leave approve failed: ${approveRes.text}`);
      assert.equal(approveRes.data.request.status, 'approved');

      // Check Monthly Attendance Report shows 'L' for Arjun on day 28
      const reportRes = await api<{
        rows: Array<{
          userId: string;
          days: Array<{ date: string; code: string }>;
          totals: { leave: number };
        }>;
      }>(`/api/reports/attendance?month=${Number(mo)}&year=${Number(yr)}`, {
        token: adminToken,
      });
      assert.equal(reportRes.status, 200);
      const arjunRow = reportRes.data.rows.find((r) => r.userId === arjunId);
      assert.ok(arjunRow, 'Arjun must be in attendance report');
      const day28 = arjunRow.days.find((d) => d.date === leaveDate);
      assert.equal(day28?.code, 'L', `Expected 'L' on ${leaveDate}, got ${day28?.code}`);
      assert.ok(arjunRow.totals.leave >= 1);
    }
  );

  await t.test(
    '6. Reimbursement KM Claim: Server computes amount = km * rate & sets exceedsTrackedFlag=true when > +20%',
    async () => {
      const ratesRes = await api<{
        perKmRateByVehicle: { bike: number };
      }>('/api/mobile/reimbursement/rates', { token: employeeArjunToken });
      assert.equal(ratesRes.status, 200);
      const bikeRate = ratesRes.data.perKmRateByVehicle.bike;
      assert.ok(bikeRate > 0);

      // Submit a 150 km bike claim on todayDate (far above Arjun's tracked ~12-20 km)
      const claimRes = await api<{
        claim: {
          _id: string;
          amount: number;
          ratePerKm: number;
          distanceKm: number;
          trackedDistanceKm: number | null;
          exceedsTrackedFlag: boolean;
        };
      }>('/api/mobile/reimbursement', {
        token: employeeArjunToken,
        body: {
          type: 'travel',
          vehicleType: 'bike',
          date: todayDate,
          distanceKm: 150,
          fromPlace: 'MG Road',
          toPlace: 'Airport & back',
          description: 'High mileage test claim',
        },
      });
      assert.equal(claimRes.status, 201, `Claim submit failed: ${claimRes.text}`);
      assert.equal(claimRes.data.claim.ratePerKm, bikeRate);
      assert.equal(claimRes.data.claim.amount, Math.round(150 * bikeRate * 100) / 100);
      assert.equal(
        claimRes.data.claim.exceedsTrackedFlag,
        true,
        'Claim > tracked + 20% must set exceedsTrackedFlag=true'
      );
      assert.ok(
        claimRes.data.claim.trackedDistanceKm !== null,
        'Should attach trackedDistanceKm from AttendanceDay'
      );
    }
  );

  await t.test(
    '7. Scheduled Ready Reports: Subscribe, Run Now -> appears in My Reports, CSV downloads, honest SMTP status',
    async () => {
      const subRes = await api<{
        subscription: { _id: string };
        smtpConfigured: boolean;
      }>('/api/reports/subscriptions', {
        token: adminToken,
        body: {
          templateId: 'task-completion',
          name: 'Acceptance Task Digest',
          frequency: 'weekly',
          time: '08:00',
          recipients: ['ops@fieldtrack.demo'],
        },
      });
      assert.equal(subRes.status, 201, `Subscribe failed: ${subRes.text}`);
      assert.equal(subRes.data.smtpConfigured, false);

      const runRes = await api<{
        report: { _id: string; downloadUrl: string; emailStatus: string; rowCount: number };
        smtpConfigured: boolean;
      }>(`/api/reports/subscriptions/${subRes.data.subscription._id}/run`, {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(runRes.status, 201, `Run subscription failed: ${runRes.text}`);
      assert.equal(runRes.data.report.emailStatus, 'not-configured');
      assert.ok(runRes.data.report.downloadUrl.startsWith('/uploads/'));

      // Verify in My Reports and download the generated CSV
      const genRes = await api<{ data: Array<{ _id: string; downloadUrl: string }> }>(
        '/api/reports/generated',
        { token: adminToken }
      );
      assert.equal(genRes.status, 200);
      assert.ok(genRes.data.data.some((r) => r._id === runRes.data.report._id));

      const csvDownload = await fetch(`${BASE}${runRes.data.report.downloadUrl}`);
      assert.equal(csvDownload.status, 200);
      const csvBody = await csvDownload.text();
      assert.ok(csvBody.includes('Due Date,Title,Employee'), 'CSV must have task report header');
    }
  );

  await t.test(
    '8. Form Builder: Admin creates form with photo + signature -> employee submits -> admin views & exports CSV',
    async () => {
      const formCreate = await api<{ form: { _id: string } }>('/api/forms', {
        token: adminToken,
        body: {
          name: 'Site Handover Form',
          description: 'Capture photo proof and customer signature on handover',
          assignedRoles: ['employee', 'manager'],
          status: 'active',
          fields: [
            { id: 'site_name', type: 'text', label: 'Site Name', required: true },
            { id: 'score', type: 'rating', label: 'Satisfaction', required: true },
            { id: 'site_photo', type: 'photo', label: 'Site Photo', required: true },
            { id: 'cust_sig', type: 'signature', label: 'Customer Signature', required: true },
          ],
        },
      });
      assert.equal(formCreate.status, 201, `Create form failed: ${formCreate.text}`);
      createdFormId = formCreate.data.form._id;

      // Employee submits with multipart photo + base64 PNG signature
      const fd = new FormData();
      fd.append(
        'answers',
        JSON.stringify({
          site_name: 'Orion Logistics Hub',
          score: 5,
          cust_sig: `data:image/png;base64,${TINY_PNG_BASE64}`,
        })
      );
      fd.append('latitude', '12.9716');
      fd.append('longitude', '77.5946');
      fd.append('site_photo', new Blob([TINY_PNG], { type: 'image/png' }), 'handover.png');

      const submitRes = await api<{
        submission: { _id: string; answers: Record<string, unknown> };
      }>(`/api/mobile/forms/${createdFormId}/submit`, {
        method: 'POST',
        token: employeeArjunToken,
        formData: fd,
      });
      assert.equal(submitRes.status, 201, `Form submit failed: ${submitRes.text}`);
      assert.ok(
        String(submitRes.data.submission.answers.site_photo || '').startsWith('/uploads/'),
        'Photo must be stored as upload URL'
      );
      assert.ok(
        String(submitRes.data.submission.answers.cust_sig || '').startsWith('/uploads/'),
        'Base64 PNG signature must be persisted as upload URL'
      );

      // Admin sees submission & exports CSV
      const subsRes = await api<{ data: Array<{ _id: string }> }>(
        `/api/forms/${createdFormId}/submissions`,
        { token: adminToken }
      );
      assert.equal(subsRes.status, 200);
      assert.equal(subsRes.data.data.length, 1);

      const csvRes = await api<string>(`/api/forms/${createdFormId}/submissions/export.csv`, {
        token: adminToken,
      });
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.text.includes('Orion Logistics Hub'));
    }
  );

  await t.test(
    '9. Multi-tenancy & RBAC: Company B isolation, Manager Priya subtree scoping, Employee 403 on all Phase 2 admin routes',
    async () => {
      const suffix = Date.now().toString().slice(-6);
      const reg = await api<{ token: string }>('/api/auth/register-company', {
        body: {
          companyName: `Phase2 Iso Corp ${suffix}`,
          timezone: 'Asia/Kolkata',
          adminName: 'Iso Admin',
          email: `iso.${suffix}@test.local`,
          phone: `+919900${suffix}`,
          password: 'IsoPassword@2026',
        },
      });
      assert.equal(reg.status, 201);
      compBAdminToken = reg.data.token;

      // Company B sees 0 of Company A's Phase 2 resources
      const [bTasks, bCusts, bLocs, bReimb, bForms] = await Promise.all([
        api<{ data: unknown[] }>('/api/tasks', { token: compBAdminToken }),
        api<{ data: unknown[] }>('/api/customers', { token: compBAdminToken }),
        api<{ data: unknown[] }>('/api/locations', { token: compBAdminToken }),
        api<{ data: unknown[] }>('/api/reimbursements', { token: compBAdminToken }),
        api<{ data: unknown[] }>('/api/forms', { token: compBAdminToken }),
      ]);
      assert.equal(bTasks.data.data.length, 0);
      assert.equal(bCusts.data.data.length, 0);
      assert.equal(bLocs.data.data.length, 0);
      assert.equal(bReimb.data.data.length, 0);
      assert.equal(bForms.data.data.length, 0);

      // Cross-tenant direct ID access blocked
      const crossTask = await api(`/api/tasks/${createdTaskId}`, { token: compBAdminToken });
      assert.equal(crossTask.status, 404);
      const crossCust = await api(`/api/customers/${createdCustomerId}`, { token: compBAdminToken });
      assert.equal(crossCust.status, 404);

      // Manager Priya cannot see Rohan's tasks (Rohan reports to Admin, not Priya)
      const rohanTaskRes = await api<{ task?: { _id: string } }>('/api/tasks', {
        token: adminToken,
        body: {
          title: 'Rohan Only Task',
          taskType: 'visit',
          assignedTo: rohanId,
          dueDate: todayDate,
          priority: 'medium',
        },
      });
      assert.equal(rohanTaskRes.status, 201);
      const priyaTasks = await api<{ data: Array<{ assignedTo: string }> }>('/api/tasks', {
        token: managerPriyaToken,
      });
      assert.equal(priyaTasks.status, 200);
      assert.ok(
        !priyaTasks.data.data.some((tk) => tk.assignedTo === rohanId),
        'Manager Priya must not see Rohan tasks outside her reporting subtree'
      );
      assert.ok(
        priyaTasks.data.data.some((tk) => tk.assignedTo === arjunId || tk.assignedTo === priyaId),
        'Manager Priya should see her own reporting subtree tasks'
      );

      // Employee gets 403 on all Phase 2 admin routes
      const adminOnlyPaths = [
        '/api/tasks',
        '/api/customers',
        '/api/locations',
        '/api/leave/requests',
        '/api/leave/balances',
        '/api/reimbursements',
        '/api/reports/templates',
        '/api/forms',
      ];
      for (const path of adminOnlyPaths) {
        const res = await api(path, { token: employeeArjunToken });
        assert.equal(res.status, 403, `Employee should get 403 on ${path}, got ${res.status}`);
      }
    }
  );

  await t.test(
    '10. Locations: Admin creates saved Location, assigns to User attendanceLocationId, employee lists via mobile API',
    async () => {
      const locRes = await api<{ location: { _id: string; name: string } }>('/api/locations', {
        token: adminToken,
        body: {
          name: 'Indiranagar Depot',
          address: '100ft Road, Indiranagar, Bengaluru',
          latitude: 12.9784,
          longitude: 77.6408,
          radiusMeters: 250,
          assignedUserIds: [arjunId],
        },
      });
      assert.equal(locRes.status, 201, `Location create failed: ${locRes.text}`);

      const updateRes = await api<{ user: { config: { attendanceLocationId?: string } } }>(
        `/api/users/${arjunId}`,
        {
          method: 'PUT',
          token: adminToken,
          body: {
            config: {
              attendanceLocationId: locRes.data.location._id,
            },
          },
        }
      );
      assert.equal(updateRes.status, 200, `User attendanceLocationId update failed: ${updateRes.text}`);

      const mobLocs = await api<{ data: Array<{ _id: string }> }>('/api/mobile/locations', {
        token: employeeArjunToken,
      });
      assert.equal(mobLocs.status, 200);
      assert.ok(mobLocs.data.data.some((l) => l._id === locRes.data.location._id));
    }
  );
});
