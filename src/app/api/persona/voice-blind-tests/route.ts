import { NextRequest, NextResponse } from "next/server";
import { getRequestUserId } from '@/lib/identity/request';
import { requireAdmin } from '@/lib/security/auth';
import { parseNewBlindTest } from "@/lib/persona/voice/ledger";
import { recordBlindTest } from "@/lib/persona/voice/ledgerStore";

export const dynamic = "force-dynamic";

/**
 * IP10: records one blind test result for a kind of piece (date, items, result). Admin only.
 * The test itself is run by hand (wugweb-voice `references/blind-test.md`); this only stores it.
 */
export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const parsed = parseNewBlindTest(await req.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const userId = getRequestUserId(req);
    return NextResponse.json({ status: "ok", test: await recordBlindTest(userId, parsed.value) }, { status: 201 });
  } catch (err) {
    console.error("[L4] voice-blind-tests POST error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
