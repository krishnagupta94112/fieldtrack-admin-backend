import type {
  HalfDayType,
  LeaveBalanceDoc,
  LeaveKind,
  ReportFrequency,
  TaskRepeat,
} from '../types';

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @) and RFC-4180 quotes values.
 */
export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function toCsvString(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((r) => r.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  return lines.join('\n');
}

/**
 * Computes the next YYYY-MM-DD due date for repeating tasks.
 */
export function computeNextRepeatDate(dueDate: string, repeat: TaskRepeat): string | null {
  if (repeat === 'none') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));

  if (repeat === 'daily') {
    dt.setUTCDate(dt.getUTCDate() + 1);
  } else if (repeat === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else if (repeat === 'monthly') {
    const targetMonth = dt.getUTCMonth() + 1;
    dt.setUTCMonth(targetMonth);
    // Clamp month-end overflow (e.g. Jan 31 -> Feb 28)
    if (dt.getUTCMonth() !== targetMonth % 12) {
      dt.setUTCDate(0);
    }
  }

  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Enumerates all YYYY-MM-DD dates inclusively between fromDate and toDate.
 */
export function enumerateDateRange(fromDate: string, toDate: string): string[] {
  const start = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [];
  }
  const dates: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && dates.length < 366) {
    const y = cursor.getUTCFullYear();
    const m = String(cursor.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cursor.getUTCDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${d}`);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/**
 * Calculates requested leave days (supports half-day 0.5 and short permission 0 quota days).
 */
export function computeLeaveDays(
  fromDate: string,
  toDate: string,
  halfDay: HalfDayType,
  kind: LeaveKind
): number {
  if (kind === 'permission') {
    return 0;
  }
  const dates = enumerateDateRange(fromDate, toDate);
  if (dates.length === 0) return 0;
  if (dates.length === 1 && halfDay !== 'none') {
    return 0.5;
  }
  return dates.length;
}

/**
 * Checks whether available balance (allotted - used - pending) covers requested days.
 */
export function getAvailableLeaveBalance(
  balance: Pick<LeaveBalanceDoc, 'allotted' | 'used' | 'pending'>,
  excludePendingDays = 0
): number {
  const effectivePending = Math.max(0, balance.pending - excludePendingDays);
  return Math.round((balance.allotted - balance.used - effectivePending) * 100) / 100;
}

export function canDeductLeaveBalance(
  balance: Pick<LeaveBalanceDoc, 'allotted' | 'used' | 'pending'>,
  daysRequested: number,
  excludePendingDays = 0
): { ok: boolean; available: number; reason?: string } {
  const available = getAvailableLeaveBalance(balance, excludePendingDays);
  if (daysRequested <= available + 1e-6) {
    return { ok: true, available };
  }
  return {
    ok: false,
    available,
    reason: `Insufficient leave balance: requested ${daysRequested} day(s), but only ${available} day(s) available.`,
  };
}

/**
 * Computes KM reimbursement amount strictly on the server and flags claims exceeding tracked distance by >20%.
 */
export function computeKmReimbursement(
  distanceKm: number,
  ratePerKm: number,
  trackedDistanceKm: number | null
): {
  amount: number;
  exceedsTrackedFlag: boolean;
  variancePercent: number | null;
} {
  const safeDist = Math.max(0, Number(distanceKm) || 0);
  const safeRate = Math.max(0, Number(ratePerKm) || 0);
  const amount = Math.round(safeDist * safeRate * 100) / 100;

  if (trackedDistanceKm === null || trackedDistanceKm === undefined) {
    return { amount, exceedsTrackedFlag: false, variancePercent: null };
  }

  if (trackedDistanceKm <= 0) {
    return {
      amount,
      exceedsTrackedFlag: safeDist > 0,
      variancePercent: safeDist > 0 ? 100 : 0,
    };
  }

  const threshold = trackedDistanceKm * 1.2;
  const variancePercent = Math.round(((safeDist - trackedDistanceKm) / trackedDistanceKm) * 100);
  return {
    amount,
    exceedsTrackedFlag: safeDist > threshold + 1e-6,
    variancePercent,
  };
}

/**
 * Parses CSV lines respecting quoted fields and commas inside quotes.
 */
export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
  }
  cells.push(current.trim());
  return cells;
}

export interface ParsedCustomerCsvRow {
  rowNumber: number;
  name: string;
  code: string;
  phone: string;
  email: string;
  contactPerson: string;
  address: string;
  assignedEmployeePhone: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  tags: string[];
  notes: string;
}

export interface CustomerCsvRowError {
  rowNumber: number;
  raw: string;
  error: string;
}

export function parseCustomerCsv(csvText: string): {
  validRows: ParsedCustomerCsvRow[];
  errors: CustomerCsvRowError[];
} {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, raw: csvText.slice(0, 80), error: 'CSV must contain a header row and at least one data row.' }],
    };
  }

  const rawHeaders = parseCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const colIdx = (aliases: string[]) => rawHeaders.findIndex((h) => aliases.includes(h));

  const nameIdx = colIdx(['name', 'customername', 'company', 'accountname']);
  const codeIdx = colIdx(['code', 'customercode']);
  const phoneIdx = colIdx(['phone', 'mobile', 'phonenumber', 'contactphone']);
  const emailIdx = colIdx(['email', 'contactemail']);
  const contactIdx = colIdx(['contactperson', 'contact', 'owner']);
  const addressIdx = colIdx(['address', 'location', 'streetaddress']);
  const assignedPhoneIdx = colIdx([
    'assignedemployeephone',
    'employeephone',
    'assignedphone',
    'repphone',
    'assignedto',
  ]);
  const latIdx = colIdx(['latitude', 'lat']);
  const lngIdx = colIdx(['longitude', 'lng', 'lon']);
  const radiusIdx = colIdx(['radiusmeters', 'radius']);
  const tagsIdx = colIdx(['tags', 'tag']);
  const notesIdx = colIdx(['notes', 'note']);

  if (nameIdx === -1) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, raw: lines[0], error: 'Missing required "name" header column.' }],
    };
  }

  const validRows: ParsedCustomerCsvRow[] = [];
  const errors: CustomerCsvRowError[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rowNumber = i + 1;
    const cells = parseCsvLine(lines[i]);
    const get = (idx: number) => (idx >= 0 && idx < cells.length ? cells[idx].trim() : '');

    const name = get(nameIdx);
    const phone = get(phoneIdx);
    const address = get(addressIdx);

    if (!name || name.length < 2) {
      errors.push({ rowNumber, raw: lines[i], error: 'Customer name is required (min 2 chars).' });
      continue;
    }
    if (!phone || phone.replace(/[^0-9+]/g, '').length < 7) {
      errors.push({ rowNumber, raw: lines[i], error: 'Valid phone number (min 7 digits) is required.' });
      continue;
    }
    if (!address || address.length < 3) {
      errors.push({ rowNumber, raw: lines[i], error: 'Customer address is required.' });
      continue;
    }

    const latRaw = get(latIdx);
    const lngRaw = get(lngIdx);
    let latitude: number | null = null;
    let longitude: number | null = null;
    if (latRaw || lngRaw) {
      const latNum = Number(latRaw);
      const lngNum = Number(lngRaw);
      if (
        !Number.isFinite(latNum) ||
        !Number.isFinite(lngNum) ||
        latNum < -90 ||
        latNum > 90 ||
        lngNum < -180 ||
        lngNum > 180
      ) {
        errors.push({ rowNumber, raw: lines[i], error: 'Invalid latitude/longitude coordinates.' });
        continue;
      }
      latitude = latNum;
      longitude = lngNum;
    }

    const radiusRaw = get(radiusIdx);
    const radiusMeters = radiusRaw && Number.isFinite(Number(radiusRaw))
      ? Math.min(5000, Math.max(30, Number(radiusRaw)))
      : 150;

    const tags = get(tagsIdx)
      ? get(tagsIdx)
          .split(/[;|]/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    validRows.push({
      rowNumber,
      name,
      code: get(codeIdx),
      phone,
      email: get(emailIdx),
      contactPerson: get(contactIdx),
      address,
      assignedEmployeePhone: get(assignedPhoneIdx),
      latitude,
      longitude,
      radiusMeters,
      tags,
      notes: get(notesIdx),
    });
  }

  return { validRows, errors };
}

/**
 * Calculates the next scheduled ISO timestamp for a report subscription.
 */
export function computeNextScheduleRun(
  frequency: ReportFrequency,
  timeHHMM: string,
  now: Date = new Date()
): string {
  const [hStr, mStr] = (timeHHMM || '08:00').split(':');
  const hours = Math.min(23, Math.max(0, Number(hStr) || 8));
  const mins = Math.min(59, Math.max(0, Number(mStr) || 0));

  const next = new Date(now.getTime());
  next.setUTCHours(hours, mins, 0, 0);

  if (frequency === 'daily') {
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  } else if (frequency === 'weekly') {
    next.setUTCDate(next.getUTCDate() + 7);
  } else if (frequency === 'monthly') {
    next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return next.toISOString();
}
