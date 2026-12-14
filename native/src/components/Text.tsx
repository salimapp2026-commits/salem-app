// Salem's Text and TextInput: React Native's own, following the person's "Text size" and
// "High contrast" choices (Language and accessibility, stores/a11yStore). Every screen
// imports these instead of react-native's; tests/textComponent.test.ts checks that.
//
// At 100 % without high contrast the style is passed through untouched, so every screen
// stays exactly as designed. The arithmetic is in lib/a11yPrefs (scaleSize, strongColor).
import type { ComponentProps, Ref } from 'react';
import { PixelRatio, StyleSheet, Text as RNText, TextInput as RNTextInput, type StyleProp, type TextStyle } from 'react-native';
import { scaleSize, strongColor } from '@/lib/a11yPrefs';
import { useA11y } from '@/stores/a11yStore';

type Extra = {
  /** The most this text may grow: 1 = never (a one-character badge, an avatar's initial). */
  maxScale?: number;
  /** Use this size instead of the saved one (the preview before saving). */
  scale?: number;
};

function useA11yStyle(style: StyleProp<TextStyle>, { maxScale, scale: forced }: Extra) {
  const saved = useA11y((s) => s.prefs.text_scale);
  const strong = useA11y((s) => s.prefs.high_contrast);
  const scale = Math.min(forced ?? saved, maxScale ?? Infinity);
  if (scale <= 1 && !strong) return { style, cap: undefined };
  const flat = StyleSheet.flatten(style) ?? {};
  const out: TextStyle = { ...flat };
  if (scale > 1 && flat.fontSize) {
    out.fontSize = scaleSize(flat.fontSize, scale);
    if (flat.lineHeight) out.lineHeight = flat.lineHeight * (out.fontSize / flat.fontSize);
  }
  if (strong && typeof flat.color === 'string') out.color = strongColor(flat.color);
  // The phone's own font size multiplies on top. Together they stop at 150 %, or at the
  // phone's size when that alone is larger.
  return { style: out, cap: scale > 1 ? Math.max(1, Math.max(1.5, PixelRatio.getFontScale()) / scale) : undefined };
}

export function Text({ maxScale, scale, style, ...rest }: ComponentProps<typeof RNText> & Extra) {
  const a = useA11yStyle(style, { maxScale, scale });
  return <RNText {...(a.cap ? { maxFontSizeMultiplier: a.cap } : null)} {...rest} style={a.style} />;
}

/** The field itself, for refs: useRef<TextInput>(null). */
export type TextInput = RNTextInput;
export function TextInput({ maxScale, scale, style, ...rest }: ComponentProps<typeof RNTextInput> & Extra & { ref?: Ref<RNTextInput> }) {
  const a = useA11yStyle(style, { maxScale, scale });
  return <RNTextInput {...(a.cap ? { maxFontSizeMultiplier: a.cap } : null)} {...rest} style={a.style} />;
}
