// "Language and accessibility" (Figma 199:694): the person's reading preferences, kept in
// profiles.a11y_prefs (jsonb). Pure: no imports, so the root vitest suite tests it directly.
//
// Two screens write the same object (Settings and Language and accessibility), so every save
// is a merge: a key this screen doesn't know is never wiped.

export type VoiceSpeed = 'slow' | 'normal' | 'fast';
export type A11yPrefs = {
  text_scale: number;
  high_contrast: boolean;
  voice_first: boolean;
  /** The read-aloud button on Rafiq's messages. */
  read_aloud: boolean;
  voice_speed: VoiceSpeed;
};

export const A11Y_DEFAULTS: A11yPrefs = {
  text_scale: 1, high_contrast: false, voice_first: false, read_aloud: true, voice_speed: 'normal',
};

/** The frame's three sizes. 115 % and 130 % (older Settings choices) keep working. */
export const TEXT_SIZES = [1, 1.25, 1.5] as const;

/** The phone engine's rate. 0.9 is what Rafiq always used. */
export const VOICE_RATE: Record<VoiceSpeed, number> = { slow: 0.7, normal: 0.9, fast: 1.15 };

/** Whatever the server or the phone stored → safe values. */
export function readPrefs(raw: unknown): A11yPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const scale = Number(r.text_scale);
  const bool = (k: string, d: boolean) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : d);
  return {
    text_scale: Number.isFinite(scale) && scale >= 1 ? Math.min(scale, 1.5) : 1,
    high_contrast: bool('high_contrast', false),
    voice_first: bool('voice_first', false),
    read_aloud: bool('read_aloud', true),
    voice_speed: r.voice_speed === 'slow' || r.voice_speed === 'fast' ? r.voice_speed : 'normal',
  };
}

/** What to write back: the stored object with only the changed keys replaced. */
export function mergePrefs(stored: unknown, patch: Partial<A11yPrefs>): Record<string, unknown> {
  return { ...(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}), ...patch };
}

/** A font size at the chosen text size. Reading sizes (up to 20) grow in full; titles grow
 *  less and less, and from 40 not at all: they are large already, and would break the line. */
export function scaleSize(size: number, scale: number): number {
  if (scale <= 1) return size;
  const part = size <= 20 ? 1 : size >= 40 ? 0 : (40 - size) / 20;
  return Math.round(size * (1 + (scale - 1) * part) * 10) / 10;
}

// High contrast: the greys Salem writes on white become near-black, the pale blues it
// writes on indigo become white. Every other colour means something (status) and stays.
const DARKER = new Set(['#4c5671', '#62677c', '#666666', '#888888', '#64748b', '#444444', '#34344a', '#828282']);
const LIGHTER = new Set(['#ddeeff', '#b9d5ff', '#dad7ff', '#c9c6f2', '#c9ccdc', 'rgba(255,255,255,0.5)']);
export function strongColor(color: string): string {
  const c = color.toLowerCase().replace(/\s/g, '');
  return DARKER.has(c) ? '#0b0d1f' : LIGHTER.has(c) ? '#ffffff' : color;
}
