type FeedbackDb = {
  feedbackLog: {
    findFirst: (args: any) => Promise<{ id: string } | null>;
    create: (args: any) => Promise<{ id: string }>;
  };
};

export type RecordFeedbackResult = { id: string; duplicate: boolean };

/**
 * Insert-first idempotent write. The unique index on
 * (decisionId, userId, feedbackType) is the source of truth: a Prisma P2002
 * means a concurrent/earlier request already stored it, so return that row.
 */
export async function recordFeedback(
  db: FeedbackDb,
  data: { decisionId: string; userId: string; feedbackType: string; comment?: string | null },
): Promise<RecordFeedbackResult> {
  const { decisionId, userId, feedbackType } = data;
  const find = () => db.feedbackLog.findFirst({ where: { decisionId, userId, feedbackType }, select: { id: true } });
  const existing = await find();
  if (existing) return { id: existing.id, duplicate: true };
  try {
    const created = await db.feedbackLog.create({ data });
    return { id: created.id, duplicate: false };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const row = await find();
      if (row) return { id: row.id, duplicate: true };
    }
    throw err;
  }
}

type MarkDb = {
  feedbackLog: {
    findMany: (args: any) => Promise<Array<{ id: string; feedbackType: string }>>;
    deleteMany: (args: any) => Promise<unknown>;
    create: (args: any) => Promise<{ id: string }>;
  };
};

export type MarkType = 'accepted' | 'rejected' | 'ignored';
export type RecordMarkResult = { id: string; duplicate: boolean; previous: MarkType | null };

/**
 * One mark per decision (R5). Marking the same way again is a no-op. A
 * different mark replaces the stored one, so History always shows the current
 * mark. Returns the mark it replaced so the caller can undo its persona effect.
 */
export async function recordMark(
  db: MarkDb,
  data: { decisionId: string; userId: string; feedbackType: MarkType; comment?: string | null },
): Promise<RecordMarkResult> {
  const { decisionId, userId, feedbackType } = data;
  const rows = await db.feedbackLog.findMany({
    where: { decisionId, userId },
    select: { id: true, feedbackType: true },
  });
  const same = rows.find((r) => r.feedbackType === feedbackType);
  if (same) return { id: same.id, duplicate: true, previous: null };

  const previous = (rows[0]?.feedbackType as MarkType | undefined) ?? null;
  await db.feedbackLog.deleteMany({ where: { decisionId, userId } });
  try {
    const created = await db.feedbackLog.create({ data: { decisionId, userId, feedbackType, comment: data.comment ?? null } });
    return { id: created.id, duplicate: false, previous };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const again = await db.feedbackLog.findMany({ where: { decisionId, userId, feedbackType }, select: { id: true, feedbackType: true } });
      if (again[0]) return { id: again[0].id, duplicate: true, previous: null };
    }
    throw err;
  }
}
