export declare const AI_SCORE_LEVELS: readonly number[];
export type AiScoreSuggestion = {
  requirements: { index: number; achieved: boolean; reason: string }[];
  requirementScore: number;
  collaborationScore: number;
  initiativeScore: number;
  note: string;
  basis: string;
  confidence: "cao" | "trung_binh" | "thap";
};
export declare function normalizeScoreSuggestion(raw: unknown, requirementCount: number): AiScoreSuggestion;
