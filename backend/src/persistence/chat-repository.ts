import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { chatMutationResultSchema, archiveRecordsSchema, uuidSchema, type ChatMutationResult } from '../../../shared/src/index';
import * as schema from './schema';

const storedResult = z.object({ schemaVersion: z.literal(1), result: chatMutationResultSchema }).strict();
type Entry = { operation: string; inputDigest: string; result: ChatMutationResult };
const memory = new WeakMap<object, Map<string, Entry>>();
const checkpointSchema = z.object({ diagramId: uuidSchema, checkpointId: uuidSchema, destructiveRequestId: uuidSchema,
  schemaVersion: z.literal(1), beforeSnapshot: archiveRecordsSchema, expectedAfterToken: z.string().min(1), createdAt: z.string().datetime() }).strict();
type Checkpoint = z.infer<typeof checkpointSchema>;
const checkpoints = new WeakMap<object, Map<string, Checkpoint>>();
export function purgeChatCheckpoints(owner: object, ids: string[]) { for (const id of ids) checkpoints.get(owner)?.delete(id); }

/** Bound to the same collection transaction as artifact writes. No pending rows are committed. */
export class ChatRepository {
  private readonly rows: Map<string, Entry>;
  private readonly db?: NodePgDatabase<typeof schema>;
  private readonly checkpoints: Map<string, Checkpoint>;
  constructor(owner: object, transaction?: unknown) {
    this.rows = memory.get(owner) ?? new Map();
    memory.set(owner, this.rows);
    this.checkpoints = checkpoints.get(owner) ?? new Map();
    checkpoints.set(owner, this.checkpoints);
    if (transaction !== undefined && transaction !== owner) this.db = transaction as NodePgDatabase<typeof schema>;
  }
  snapshot() { return structuredClone({ rows: this.rows, checkpoints: this.checkpoints }); }
  restore(snapshot: ReturnType<ChatRepository['snapshot']>) {
    this.rows.clear(); for (const [key, value] of snapshot.rows) this.rows.set(key, value);
    this.checkpoints.clear(); for (const [key, value] of snapshot.checkpoints) this.checkpoints.set(key, value);
  }
  async getCheckpoint(diagramId: string): Promise<Checkpoint | undefined> {
    if (!this.db) return structuredClone(this.checkpoints.get(diagramId));
    const [row] = await this.db.select().from(schema.chatRecoveryCheckpoints).where(eq(schema.chatRecoveryCheckpoints.diagramId, diagramId));
    return row && checkpointSchema.parse({ ...row, createdAt: row.createdAt.toISOString() });
  }
  async putCheckpoint(input: Checkpoint) {
    const checkpoint = checkpointSchema.parse(input);
    if (!this.db) { this.checkpoints.set(checkpoint.diagramId, structuredClone(checkpoint)); return; }
    const row = { ...checkpoint, createdAt: new Date(checkpoint.createdAt) };
    await this.db.insert(schema.chatRecoveryCheckpoints).values(row).onConflictDoUpdate({ target: schema.chatRecoveryCheckpoints.diagramId, set: row });
  }
  async deleteCheckpoint(diagramId: string) {
    if (this.db) await this.db.delete(schema.chatRecoveryCheckpoints).where(eq(schema.chatRecoveryCheckpoints.diagramId, diagramId));
    else this.checkpoints.delete(diagramId);
  }
  async get(requestId: string): Promise<Entry | undefined> {
    if (!this.db) return structuredClone(this.rows.get(requestId));
    const [row] = await this.db.select().from(schema.chatOperationResults).where(eq(schema.chatOperationResults.requestId, requestId));
    return row && { operation: row.operation, inputDigest: row.inputDigest, result: storedResult.parse(row.result).result };
  }
  async commit(requestId: string, operation: string, inputDigest: string, result: ChatMutationResult) {
    const validated = chatMutationResultSchema.parse(result);
    if (this.db) await this.db.insert(schema.chatOperationResults).values({ requestId, operation, inputDigest, diagramId: validated.diagramId, result: { schemaVersion: 1, result: validated } });
    else {
      if (this.rows.has(requestId)) throw new Error('Duplicate committed request');
      this.rows.set(requestId, structuredClone({ operation, inputDigest, result: validated }));
    }
  }
}
