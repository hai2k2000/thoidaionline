export type AssistantPageContext = { path: string; kind: "task" | "record" | "person" | "page"; id: string | null; label: string | null };
export declare function parsePageContext(raw: unknown): AssistantPageContext | null;
export declare function pagePromptBlock(page: AssistantPageContext | null | undefined): string;
export declare function toolStatusText(names: readonly string[]): string;
export declare function pageSuggestions(path: string | null | undefined, scope?: "leader" | "self"): string[];
