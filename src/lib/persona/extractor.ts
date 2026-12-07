/**
 * Layer 4 — Persona Extraction Engine
 * Analyzes human text and extracts:
 * - tone
 * - communication patterns
 * - writing structure
 * - behavioral markers
 *
 * The measurements (and every formula) live in ./measure.ts, which is pure and
 * testable without a database. This module only persists the patterns.
 */

import { postgres } from "@/lib/db/postgres";
import type { PersonaEvidenceInput, ExtractedEvidence } from "./types";
import { measureText } from "./measure";

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export async function extractPersonaEvidence(input: PersonaEvidenceInput): Promise<ExtractedEvidence> {
  const text = (input.outputText || "").trim();
  const { tone, writingStructure, behavioralMarkers } = measureText(text);

  const pattern = await postgres.communicationPattern.create({
    data: {
      userId: input.userId,
      patternType: "structure",
      patternValue: writingStructure as unknown as any,
      confidence: clamp(0.55 + behavioralMarkers.executionFocus * 0.2),
      sampleCount: 1,
    },
  });

  // Extract additional communication patterns
  if (tone.directness > 0.6) {
    await postgres.communicationPattern.create({
      data: {
        userId: input.userId,
        patternType: "tone",
        patternValue: { directness: tone.directness, formality: tone.formality } as any,
        confidence: clamp(tone.directness * 0.9),
        sampleCount: 1,
      },
    });
  }

  if (behavioralMarkers.abstractionPreference > 0.5) {
    await postgres.communicationPattern.create({
      data: {
        userId: input.userId,
        patternType: "abstraction",
        patternValue: { level: behavioralMarkers.abstractionPreference } as any,
        confidence: clamp(behavioralMarkers.abstractionPreference * 0.85),
        sampleCount: 1,
      },
    });
  }

  return {
    tone,
    pattern,
    writingStructure,
    behavioralMarkers,
  };
}
