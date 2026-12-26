export const languages = ['zh-CN', 'ja', 'en'] as const;
export type Language = (typeof languages)[number];
export type Player = 'left' | 'right';
export type Volume = 'master' | 'music' | 'effects';

export const swingSpeeds = [0.8, 1, 1.2] as const;
export interface Preferences {
  readonly swingSpeed: (typeof swingSpeeds)[number];
  readonly language: Language;
  readonly audio: Readonly<Record<Volume, number>> & {
    readonly jointCue: boolean;
    readonly muteInBackground: boolean;
  };
  readonly keys: Readonly<Record<Player, string>>;
}

export const storageKey = 'tidehook.settings';

export function systemLanguage(preferred: readonly string[]): Language {
  for (const locale of preferred) {
    const lower = locale.toLowerCase();
    if (lower === 'zh' || /^(zh-hans|zh-cn|zh-sg)(-|$)/.test(lower)) return 'zh-CN';
    if (/^ja(-|$)/.test(lower)) return 'ja';
    if (/^en(-|$)/.test(lower)) return 'en';
  }
  return 'en';
}

export function defaults(language: Language): Preferences {
  return {
    language,
    swingSpeed: 1,
    audio: { master: 80, music: 50, effects: 80, jointCue: true, muteInBackground: true },
    keys: { left: 'KeyF', right: 'KeyJ' },
  };
}

type BindingError = 'unsupportedKey' | 'duplicateKey';

function allowedKey(code: unknown): code is string {
  return (
    typeof code === 'string' && /^(Key[A-Z]|Digit[0-9]|Arrow(Up|Down|Left|Right)|Space)$/.test(code)
  );
}

export function bindKey(
  settings: Preferences,
  player: Player,
  code: string,
): { settings: Preferences } | { error: BindingError } {
  const partner = player === 'left' ? 'right' : 'left';
  if (!allowedKey(code)) return { error: 'unsupportedKey' };
  if (settings.keys[partner] === code) return { error: 'duplicateKey' };
  return { settings: { ...settings, keys: { ...settings.keys, [player]: code } } };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function volume(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 100
    ? raw
    : fallback;
}

function bool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

function isLanguage(value: unknown): value is Language {
  return languages.some((language) => language === value);
}

export function readPreferences(raw: string | null, fallback: Language): Preferences {
  const base = defaults(fallback);
  if (!raw) return base;
  let saved: Record<string, unknown>;
  try {
    saved = record(JSON.parse(raw));
  } catch {
    return base;
  }
  if (saved.version !== 1) return base;

  const audio = record(saved.audio);
  const keys = record(saved.keys);
  return {
    swingSpeed: swingSpeeds.find((speed) => speed === saved.swingSpeed) ?? base.swingSpeed,
    language: isLanguage(saved.language) ? saved.language : base.language,
    audio: {
      master: volume(audio.master, base.audio.master),
      music: volume(audio.music, base.audio.music),
      effects: volume(audio.effects, base.audio.effects),
      jointCue: bool(audio.jointCue, base.audio.jointCue),
      muteInBackground: bool(audio.muteInBackground, base.audio.muteInBackground),
    },
    keys:
      allowedKey(keys.left) && allowedKey(keys.right) && keys.left !== keys.right
        ? { left: keys.left, right: keys.right }
        : base.keys,
  };
}

export function serializePreferences(settings: Preferences): string {
  return JSON.stringify({ version: 1, ...settings });
}
