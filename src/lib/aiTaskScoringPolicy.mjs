/** Chuẩn hoá điểm AI gợi ý cho phiếu chấm hoàn thành (60 / 20 / 20). Không bao giờ tự lưu. */
export const AI_SCORE_LEVELS = Object.freeze([5, 10, 15, 20]);

const level = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return AI_SCORE_LEVELS.reduce((best, item) => (Math.abs(item - number) < Math.abs(best - number) ? item : best), 10);
};
const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function normalizeScoreSuggestion(raw, requirementCount) {
  const input = raw && typeof raw === "object" ? raw : {};
  const items = Array.isArray(input.requirements) ? input.requirements : [];
  const requirements = Array.from({ length: requirementCount }, (_, index) => {
    const found = items.find((item) => item && Number(item.index) === index);
    return { index, achieved: found?.achieved === true, reason: text(found?.reason, 400) };
  });
  const achieved = requirements.filter((item) => item.achieved).length;
  const requirementScore = requirementCount
    ? Number((achieved * 60 / requirementCount).toFixed(2))
    : Math.min(60, Math.max(0, Number.isFinite(Number(input.requirementScore)) ? Math.round(Number(input.requirementScore) * 100) / 100 : 0));
  return {
    requirements,
    requirementScore,
    collaborationScore: level(input.collaborationScore),
    initiativeScore: level(input.initiativeScore),
    note: text(input.note, 2000),
    basis: text(input.basis, 1000),
    confidence: ["cao", "trung_binh", "thap"].includes(input.confidence) ? input.confidence : "trung_binh",
  };
}
