import { NextRequest, NextResponse } from "next/server";
import { getRequestUserId } from '@/lib/identity/request';
import { requireAdmin } from '@/lib/security/auth';
import { isSampleStatus, parseNewSample } from "@/lib/persona/voice/ledger";
import { addVoiceSample, loadVoiceConfidence, setVoiceSampleStatus } from "@/lib/persona/voice/ledgerStore";

export const dynamic = "force-dynamic";

/**
 * Voice ledger (IP5, SK7, C3). Admin only.
 * GET: confidence per kind of piece and the ledger rows, never the text.
 * POST: files a piece the owner pasted or marked as his; the AI-text gate runs and its verdict is stored.
 * PATCH: moves a piece between in use, held back and removed.
 */
export async function GET(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const userId = getRequestUserId(req);
    return NextResponse.json(await loadVoiceConfidence(userId));
  } catch (err) {
    console.error("[L4] voice-ledger GET error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const body = await req.json().catch(() => null);
    const parsed = parseNewSample(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const userId = getRequestUserId(req);
    const result = await addVoiceSample(userId, parsed.value);
    return NextResponse.json(result, { status: result.status === "added" ? 201 : 200 });
  } catch (err) {
    console.error("[L4] voice-ledger POST error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const body = (await req.json().catch(() => null)) as { id?: unknown; status?: unknown } | null;
    if (typeof body?.id !== "string" || !body.id) return NextResponse.json({ error: "Say which piece." }, { status: 400 });
    if (!isSampleStatus(body.status)) return NextResponse.json({ error: "Choose in use, held back or removed." }, { status: 400 });
    const userId = getRequestUserId(req);
    const entry = await setVoiceSampleStatus(userId, body.id, body.status);
    if (!entry) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ status: "ok", entry });
  } catch (err) {
    console.error("[L4] voice-ledger PATCH error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
