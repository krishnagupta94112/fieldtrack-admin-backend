import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import type {
  AttendanceDayDoc,
  AuditLogDoc,
  BranchDoc,
  CompanyDoc,
  CustomerDoc,
  DepartmentDoc,
  FormSubmissionDoc,
  FormTemplateDoc,
  GeneratedReportDoc,
  LeaveBalanceDoc,
  LeaveRequestDoc,
  LeaveTypeDoc,
  LocationDoc,
  LocationPointDoc,
  NotificationDoc,
  ReimbursementClaimDoc,
  ReimbursementSettingsDoc,
  ReportSubscriptionDoc,
  TaskDoc,
  UserDoc,
  VisitDoc,
} from '../types';
import {
  AttendanceDayModel,
  AuditLogModel,
  BranchModel,
  CompanyModel,
  CustomerModel,
  DepartmentModel,
  FormSubmissionModel,
  FormTemplateModel,
  GeneratedReportModel,
  LeaveBalanceModel,
  LeaveRequestModel,
  LeaveTypeModel,
  LocationModel,
  LocationPointModel,
  NotificationModel,
  ReimbursementClaimModel,
  ReimbursementSettingsModel,
  ReportSubscriptionModel,
  TaskModel,
  UserModel,
  VisitModel,
} from '../models/mongooseModels';

export interface DatabaseState {
  companies: CompanyDoc[];
  branches: BranchDoc[];
  departments: DepartmentDoc[];
  users: UserDoc[];
  attendanceDays: AttendanceDayDoc[];
  locationPoints: LocationPointDoc[];
  visits: VisitDoc[];
  notifications: NotificationDoc[];
  auditLogs: AuditLogDoc[];
  // Phase 2 collections
  tasks: TaskDoc[];
  customers: CustomerDoc[];
  locations: LocationDoc[];
  leaveTypes: LeaveTypeDoc[];
  leaveBalances: LeaveBalanceDoc[];
  leaveRequests: LeaveRequestDoc[];
  reimbursementSettings: ReimbursementSettingsDoc[];
  reimbursementClaims: ReimbursementClaimDoc[];
  reportSubscriptions: ReportSubscriptionDoc[];
  generatedReports: GeneratedReportDoc[];
  formTemplates: FormTemplateDoc[];
  formSubmissions: FormSubmissionDoc[];
}

export type CollectionName = keyof DatabaseState;

const EMPTY_STATE: DatabaseState = {
  companies: [],
  branches: [],
  departments: [],
  users: [],
  attendanceDays: [],
  locationPoints: [],
  visits: [],
  notifications: [],
  auditLogs: [],
  tasks: [],
  customers: [],
  locations: [],
  leaveTypes: [],
  leaveBalances: [],
  leaveRequests: [],
  reimbursementSettings: [],
  reimbursementClaims: [],
  reportSubscriptions: [],
  generatedReports: [],
  formTemplates: [],
  formSubmissions: [],
};

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'fieldtrack-db.json');

export function generateObjectId(): string {
  return crypto.randomBytes(12).toString('hex');
}

function normalizeDoc<T extends { _id: unknown }>(raw: T): T {
  const maybeDoc = raw as unknown as { toObject?: () => Record<string, unknown> };
  const obj = typeof maybeDoc.toObject === 'function'
    ? maybeDoc.toObject()
    : ({ ...raw } as Record<string, unknown>);

  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val && typeof val === 'object' && '_bsontype' in (val as Record<string, unknown>)) {
      obj[key] = String(val);
    } else if (val instanceof Date) {
      obj[key] = val.toISOString();
    } else if (Array.isArray(val)) {
      obj[key] = val.map((el) =>
        el && typeof el === 'object' && '_bsontype' in (el as Record<string, unknown>)
          ? String(el)
          : el
      );
    }
  }
  if (obj._id !== undefined && obj._id !== null) {
    obj._id = String(obj._id);
  }
  return obj as T;
}

class FieldTrackStore {
  private mode: 'mongo' | 'file' = 'file';
  private initialized = false;
  private state: DatabaseState = structuredClone(EMPTY_STATE);

  private mongooseMap(): Record<CollectionName, mongoose.Model<unknown>> {
    return {
      companies: CompanyModel as unknown as mongoose.Model<unknown>,
      branches: BranchModel as unknown as mongoose.Model<unknown>,
      departments: DepartmentModel as unknown as mongoose.Model<unknown>,
      users: UserModel as unknown as mongoose.Model<unknown>,
      attendanceDays: AttendanceDayModel as unknown as mongoose.Model<unknown>,
      locationPoints: LocationPointModel as unknown as mongoose.Model<unknown>,
      visits: VisitModel as unknown as mongoose.Model<unknown>,
      notifications: NotificationModel as unknown as mongoose.Model<unknown>,
      auditLogs: AuditLogModel as unknown as mongoose.Model<unknown>,
      tasks: TaskModel as unknown as mongoose.Model<unknown>,
      customers: CustomerModel as unknown as mongoose.Model<unknown>,
      locations: LocationModel as unknown as mongoose.Model<unknown>,
      leaveTypes: LeaveTypeModel as unknown as mongoose.Model<unknown>,
      leaveBalances: LeaveBalanceModel as unknown as mongoose.Model<unknown>,
      leaveRequests: LeaveRequestModel as unknown as mongoose.Model<unknown>,
      reimbursementSettings: ReimbursementSettingsModel as unknown as mongoose.Model<unknown>,
      reimbursementClaims: ReimbursementClaimModel as unknown as mongoose.Model<unknown>,
      reportSubscriptions: ReportSubscriptionModel as unknown as mongoose.Model<unknown>,
      generatedReports: GeneratedReportModel as unknown as mongoose.Model<unknown>,
      formTemplates: FormTemplateModel as unknown as mongoose.Model<unknown>,
      formSubmissions: FormSubmissionModel as unknown as mongoose.Model<unknown>,
    };
  }

  public getMode(): 'mongo' | 'file' {
    return this.mode;
  }

  public async connect(): Promise<void> {
    if (this.initialized) return;

    const mongoUri = process.env.MONGODB_URI?.trim();
    if (mongoUri) {
      try {
        await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
        this.mode = 'mongo';
        this.initialized = true;
        console.log('[FieldTrack DB] Connected to MongoDB via Mongoose.');
        return;
      } catch (err) {
        console.warn(
          '[FieldTrack DB] Could not connect to MONGODB_URI, falling back to local disk store:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    // Local persistent JSON store
    this.mode = 'file';
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DATA_FILE)) {
      try {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<DatabaseState>;
        this.state = {
          companies: parsed.companies ?? [],
          branches: parsed.branches ?? [],
          departments: parsed.departments ?? [],
          users: parsed.users ?? [],
          attendanceDays: parsed.attendanceDays ?? [],
          locationPoints: parsed.locationPoints ?? [],
          visits: parsed.visits ?? [],
          notifications: parsed.notifications ?? [],
          auditLogs: parsed.auditLogs ?? [],
          tasks: parsed.tasks ?? [],
          customers: parsed.customers ?? [],
          locations: parsed.locations ?? [],
          leaveTypes: parsed.leaveTypes ?? [],
          leaveBalances: parsed.leaveBalances ?? [],
          leaveRequests: parsed.leaveRequests ?? [],
          reimbursementSettings: parsed.reimbursementSettings ?? [],
          reimbursementClaims: parsed.reimbursementClaims ?? [],
          reportSubscriptions: parsed.reportSubscriptions ?? [],
          generatedReports: parsed.generatedReports ?? [],
          formTemplates: parsed.formTemplates ?? [],
          formSubmissions: parsed.formSubmissions ?? [],
        };
      } catch {
        this.state = structuredClone(EMPTY_STATE);
      }
    }
    this.initialized = true;
    console.log(`[FieldTrack DB] Using persistent local disk store (${DATA_FILE}).`);
  }

  private persistFile(): void {
    if (this.mode !== 'file') return;
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${DATA_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf-8');
    fs.renameSync(tmp, DATA_FILE);
  }

  public async clearAll(): Promise<void> {
    if (this.mode === 'mongo') {
      const models = Object.values(this.mongooseMap());
      await Promise.all(models.map((m) => m.deleteMany({})));
      return;
    }
    this.state = structuredClone(EMPTY_STATE);
    this.persistFile();
  }

  public async find<K extends CollectionName>(
    collection: K,
    predicate?: (item: DatabaseState[K][number]) => boolean
  ): Promise<DatabaseState[K]> {
    if (this.mode === 'mongo') {
      const model = this.mongooseMap()[collection];
      const docs = (await model.find({}).lean()) as Array<{ _id: unknown }>;
      const normalized = docs.map((d) => normalizeDoc(d)) as DatabaseState[K];
      return (predicate
        ? normalized.filter(predicate as (item: unknown) => boolean)
        : normalized) as DatabaseState[K];
    }
    const arr = this.state[collection];
    const filtered = predicate
      ? arr.filter(predicate as (item: unknown) => boolean)
      : arr;
    return structuredClone(filtered) as DatabaseState[K];
  }

  public async findOne<K extends CollectionName>(
    collection: K,
    predicate: (item: DatabaseState[K][number]) => boolean
  ): Promise<DatabaseState[K][number] | null> {
    const items = await this.find(collection, predicate);
    return items.length > 0 ? items[0] : null;
  }

  public async findById<K extends CollectionName>(
    collection: K,
    id: string
  ): Promise<DatabaseState[K][number] | null> {
    return this.findOne(collection, (item) => item._id === id);
  }

  public async insert<K extends CollectionName>(
    collection: K,
    doc: Omit<DatabaseState[K][number], '_id' | 'createdAt' | 'updatedAt'> & {
      _id?: string;
      createdAt?: string;
      updatedAt?: string;
    }
  ): Promise<DatabaseState[K][number]> {
    const now = new Date().toISOString();
    const record = {
      ...doc,
      _id: doc._id ?? generateObjectId(),
      createdAt: doc.createdAt ?? now,
      updatedAt: doc.updatedAt ?? now,
    } as DatabaseState[K][number];

    if (this.mode === 'mongo') {
      const model = this.mongooseMap()[collection];
      const created = await model.create(record);
      return normalizeDoc(created as unknown as { _id: unknown }) as DatabaseState[K][number];
    }

    (this.state[collection] as unknown[]).push(structuredClone(record));
    this.persistFile();
    return structuredClone(record);
  }

  public async insertMany<K extends CollectionName>(
    collection: K,
    docs: Array<
      Omit<DatabaseState[K][number], '_id' | 'createdAt' | 'updatedAt'> & {
        _id?: string;
        createdAt?: string;
        updatedAt?: string;
      }
    >
  ): Promise<DatabaseState[K]> {
    if (docs.length === 0) return [] as DatabaseState[K];
    const now = new Date().toISOString();
    const records = docs.map((d) => ({
      ...d,
      _id: d._id ?? generateObjectId(),
      createdAt: d.createdAt ?? now,
      updatedAt: d.updatedAt ?? now,
    })) as DatabaseState[K];

    if (this.mode === 'mongo') {
      const model = this.mongooseMap()[collection];
      const inserted = await model.insertMany(records, { ordered: false });
      return inserted.map((d) => normalizeDoc(d as unknown as { _id: unknown })) as DatabaseState[K];
    }

    (this.state[collection] as unknown[]).push(...structuredClone(records));
    this.persistFile();
    return structuredClone(records);
  }

  public async updateById<K extends CollectionName>(
    collection: K,
    id: string,
    patch: Partial<DatabaseState[K][number]>
  ): Promise<DatabaseState[K][number] | null> {
    const updatedAt = new Date().toISOString();
    if (this.mode === 'mongo') {
      const model = this.mongooseMap()[collection];
      const updated = await model
        .findByIdAndUpdate(id, { $set: { ...patch, updatedAt } }, { new: true })
        .lean();
      return updated ? (normalizeDoc(updated as { _id: unknown }) as DatabaseState[K][number]) : null;
    }

    const list = this.state[collection] as Array<{ _id: string }>;
    const idx = list.findIndex((item) => item._id === id);
    if (idx === -1) return null;
    const merged = {
      ...list[idx],
      ...structuredClone(patch),
      _id: id,
      updatedAt,
    };
    list[idx] = merged;
    this.persistFile();
    return structuredClone(merged) as DatabaseState[K][number];
  }

  public async deleteById<K extends CollectionName>(
    collection: K,
    id: string
  ): Promise<boolean> {
    if (this.mode === 'mongo') {
      const model = this.mongooseMap()[collection];
      const res = await model.findByIdAndDelete(id);
      return Boolean(res);
    }

    const list = this.state[collection] as Array<{ _id: string }>;
    const idx = list.findIndex((item) => item._id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    this.persistFile();
    return true;
  }

  /**
   * Atomically claims an unassigned active customer within the caller's company.
   * Uses MongoDB single-document findOneAndUpdate in mongo mode, and a synchronous
   * single-tick check-and-set in file mode so concurrent claims never double-assign.
   */
  public async claimCustomerAtomic(
    companyId: string,
    customerId: string,
    userId: string
  ): Promise<
    | { status: 'claimed'; customer: CustomerDoc }
    | { status: 'not_found' }
    | { status: 'already_assigned'; assignedTo: string }
  > {
    const updatedAt = new Date().toISOString();

    if (this.mode === 'mongo') {
      const updated = await CustomerModel.findOneAndUpdate(
        {
          _id: customerId,
          companyId,
          status: 'active',
          $or: [{ assignedTo: null }, { assignedTo: { $exists: false } }],
        },
        { $set: { assignedTo: userId, updatedAt } },
        { new: true }
      ).lean();

      if (updated) {
        return {
          status: 'claimed',
          customer: normalizeDoc(updated as { _id: unknown }) as CustomerDoc,
        };
      }

      const existing = await CustomerModel.findOne({ _id: customerId, companyId }).lean();
      if (!existing || existing.status !== 'active') {
        return { status: 'not_found' };
      }
      return {
        status: 'already_assigned',
        assignedTo: String(existing.assignedTo),
      };
    }

    const existing = this.state.customers.find(
      (c) => c._id === customerId && c.companyId === companyId
    );
    if (!existing || existing.status !== 'active') {
      return { status: 'not_found' };
    }
    if (existing.assignedTo) {
      return {
        status: 'already_assigned',
        assignedTo: existing.assignedTo,
      };
    }
    existing.assignedTo = userId;
    existing.updatedAt = updatedAt;
    this.persistFile();
    return {
      status: 'claimed',
      customer: structuredClone(existing),
    };
  }
}

export const db = new FieldTrackStore();
