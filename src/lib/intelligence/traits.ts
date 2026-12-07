import { postgres } from "../db/postgres"

/**
 * Confidence-weighted trait update in `behavioral_traits`, the one trait store
 * (R12, 10-DR4; `trait_scores` is retired). Used by the verify_l4 script.
 */
export interface TraitUpdate {
  userId: string
  trait: string
  newScore: number
  newConfidence: number
  sourceId: string
}

export async function updateTrait(params: TraitUpdate) {
  const { userId, trait, newScore, newConfidence } = params

  const existing = await postgres.behavioralTrait.findUnique({
    where: { userId_traitName: { userId, traitName: trait } },
  })

  if (!existing) {
    return postgres.behavioralTrait.create({
      data: {
        userId,
        traitName: trait,
        traitValue: newScore,
        confidence: newConfidence,
        evidenceCount: 1,
        sourceLayer: "L4",
      },
    })
  }

  // Weighted score update
  const mergedScore =
    (existing.traitValue * existing.confidence + newScore * newConfidence) /
    (existing.confidence + newConfidence)

  // Confidence growth
  const mergedConfidence = Math.min(
    1.0,
    (existing.confidence * existing.evidenceCount + newConfidence) / (existing.evidenceCount + 1)
  )

  return postgres.behavioralTrait.update({
    where: { id: existing.id },
    data: {
      traitValue: mergedScore,
      confidence: mergedConfidence,
      evidenceCount: existing.evidenceCount + 1,
    },
  })
}
