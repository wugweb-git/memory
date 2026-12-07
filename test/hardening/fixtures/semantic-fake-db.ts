/**
 * In-memory stand-in for the Prisma client, covering only the calls the L2.5 engine makes.
 * Filters: scalar equality, `in`, `lt`, `lte`, `gt`, `gte`, `has`, `startsWith`, `not`, `equals`,
 * `OR`, `AND`, and nested compound unique keys. Writes: scalar set, `push`, `increment`.
 * Unique keys are enforced on create (throws P2002), as the real table does.
 */
import { randomUUID } from 'crypto';

const OPS = new Set(['in', 'lt', 'lte', 'gt', 'gte', 'has', 'startsWith', 'not', 'equals', 'increment', 'push', 'set']);

const isPlainObject = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const isOpObject = (v: any) => isPlainObject(v) && Object.keys(v).some((k) => OPS.has(k));
const num = (v: any) => (v instanceof Date ? v.getTime() : v);

function matchValue(actual: any, cond: any): boolean {
  if (cond === undefined) return true;
  if (cond === null) return actual === null || actual === undefined;
  if (isOpObject(cond)) {
    for (const [op, arg] of Object.entries(cond)) {
      if (op === 'in' && !(arg as any[]).includes(actual)) return false;
      if (op === 'lt' && !(num(actual) < num(arg))) return false;
      if (op === 'lte' && !(num(actual) <= num(arg))) return false;
      if (op === 'gt' && !(num(actual) > num(arg))) return false;
      if (op === 'gte' && !(num(actual) >= num(arg))) return false;
      if (op === 'has' && !(Array.isArray(actual) && actual.includes(arg))) return false;
      if (op === 'startsWith' && !(typeof actual === 'string' && actual.startsWith(arg))) return false;
      if (op === 'not' && matchValue(actual, arg)) return false;
      if (op === 'equals' && actual !== arg) return false;
    }
    return true;
  }
  if (cond instanceof Date) return num(actual) === num(cond);
  return actual === cond;
}

function matchWhere(row: Record<string, any>, where: any): boolean {
  for (const [key, value] of Object.entries(where ?? {})) {
    if (value === undefined) continue;
    if (key === 'OR') {
      if (!(value as any[]).some((sub) => matchWhere(row, sub))) return false;
      continue;
    }
    if (key === 'AND') {
      if (!(value as any[]).every((sub) => matchWhere(row, sub))) return false;
      continue;
    }
    // Nested compound unique key, e.g. { normalized_name_type_test_run_id: { normalized_name, type, test_run_id } }
    if (!(key in row) && isPlainObject(value) && !isOpObject(value)) {
      if (!matchWhere(row, value)) return false;
      continue;
    }
    if (!matchValue(row[key], value)) return false;
  }
  return true;
}

function applyData(row: Record<string, any>, data: Record<string, any>) {
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined) continue;
    if (isPlainObject(value) && ('push' in value || 'increment' in value || 'set' in value)) {
      if ('push' in value) {
        const add = Array.isArray(value.push) ? value.push : [value.push];
        row[key] = [...(row[key] ?? []), ...add];
      } else if ('increment' in value) {
        row[key] = (row[key] ?? 0) + value.increment;
      } else {
        row[key] = value.set;
      }
    } else {
      row[key] = value;
    }
  }
}

export interface FakeTableSpec {
  defaults?: Record<string, any>;
  unique?: string[][];
}

class FakeTable {
  rows: Record<string, any>[] = [];
  constructor(private spec: FakeTableSpec = {}) {}

  private find(where: any) {
    return this.rows.filter((r) => matchWhere(r, where));
  }

  private insert(data: Record<string, any>) {
    const row: Record<string, any> = { id: randomUUID(), created_at: new Date(), ...this.spec.defaults, ...data };
    for (const cols of this.spec.unique ?? []) {
      if (this.rows.some((r) => cols.every((c) => r[c] === row[c]))) {
        const err: any = new Error(`Unique constraint failed on ${cols.join(',')}`);
        err.code = 'P2002';
        throw err;
      }
    }
    for (const key of Object.keys(row)) {
      if (Array.isArray(row[key])) row[key] = [...row[key]];
    }
    this.rows.push(row);
    return { ...row };
  }

  async findFirst(args: any = {}) {
    const r = this.find(args.where)[0];
    return r ? { ...r } : null;
  }
  async findUnique(args: any = {}) {
    return this.findFirst(args);
  }
  async findMany(args: any = {}) {
    const out = this.find(args.where);
    return (args.take ? out.slice(0, args.take) : out).map((r) => ({ ...r }));
  }
  async create(args: any) {
    return this.insert(args.data);
  }
  async update(args: any) {
    const row = this.find(args.where)[0];
    if (!row) throw Object.assign(new Error('Record to update not found'), { code: 'P2025' });
    applyData(row, args.data);
    return { ...row };
  }
  async updateMany(args: any) {
    const rows = this.find(args.where);
    rows.forEach((row) => applyData(row, args.data));
    return { count: rows.length };
  }
  async upsert(args: any) {
    const row = this.find(args.where)[0];
    if (row) {
      applyData(row, args.update);
      return { ...row };
    }
    return this.insert(args.create);
  }
  async delete(args: any) {
    const idx = this.rows.findIndex((r) => matchWhere(r, args.where));
    if (idx < 0) throw Object.assign(new Error('Record to delete does not exist'), { code: 'P2025' });
    const [removed] = this.rows.splice(idx, 1);
    return { ...removed };
  }
  async deleteMany(args: any = {}) {
    const keep: Record<string, any>[] = [];
    let count = 0;
    for (const r of this.rows) {
      if (matchWhere(r, args.where)) count += 1;
      else keep.push(r);
    }
    this.rows = keep;
    return { count };
  }
  async count(args: any = {}) {
    return this.find(args.where).length;
  }
}

export interface FakeDb {
  memoryPacket: FakeTable;
  signal: FakeTable;
  semanticObject: FakeTable;
  entity: FakeTable;
  entityAlias: FakeTable;
  relationship: FakeTable;
  pendingEdge: FakeTable;
}

/** A fresh database. Each table mirrors the Prisma defaults and unique keys in prisma/postgres/schema.prisma. */
export function createFakeDb(): FakeDb {
  return {
    memoryPacket: new FakeTable({ defaults: { test_run_id: 'PROD', processing_lock: false, locked_at: null, status: 'active' } }),
    signal: new FakeTable({ defaults: { test_run_id: 'PROD' } }),
    semanticObject: new FakeTable({ defaults: { test_run_id: 'PROD', fallback: false, source_type: 'llm', processing_state: 'complete' } }),
    entity: new FakeTable({
      defaults: {
        verified: false, fallback: false, source_type: 'llm', packet_ids: [], source_chunk_ids: [], occurrences: 1,
        processing_state: 'complete', test_run_id: 'PROD', metadata: null,
      },
      unique: [['normalized_name', 'type', 'test_run_id']],
    }),
    entityAlias: new FakeTable({ defaults: { test_run_id: 'PROD' } }),
    relationship: new FakeTable({
      defaults: { verified: false, source_chunk_ids: [], processing_state: 'complete', test_run_id: 'PROD' },
      unique: [['dedup_hash', 'test_run_id']],
    }),
    pendingEdge: new FakeTable({ defaults: { test_run_id: 'PROD' } }),
  } as unknown as FakeDb;
}

/** Adds a memory packet row (L2 already complete) to the fake. */
export async function addPacket(db: FakeDb, id: string, content: unknown, testRunId = 'TEST_UNIT') {
  return db.memoryPacket.create({ data: { id, content, test_run_id: testRunId, processing_status: 'complete' } });
}
