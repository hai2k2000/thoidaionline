export declare const SPEECH_MAX_CHARS: number;
export declare function speechPlainText(markdown: unknown): string;
export declare function googleTtsBody(text: string, voiceName?: string | null): {
  input: { text: string };
  voice: { languageCode: "vi-VN"; name?: string; ssmlGender?: "FEMALE" };
  audioConfig: { audioEncoding: "MP3"; speakingRate: number };
};
