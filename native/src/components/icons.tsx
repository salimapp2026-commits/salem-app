// The design's icons, exported as SVG from the Figma file (Lucide set, plus
// the dose symbols and the care-circle lines). One component per icon; colour
// and size by prop. Icons that point (arrow-left) flip in right-to-left.
import type { ReactNode } from 'react';
import { I18nManager } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { colors } from '@/theme/tokens';

type P = { size?: number; color?: string; opacity?: number };
const stroke = (color: string, width = 2, opacity = 1) => ({
  stroke: color, strokeWidth: width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, strokeOpacity: opacity, fill: 'none',
});
const flip = I18nManager.isRTL ? { transform: [{ scaleX: -1 }] } : undefined;

export function HomeIcon({ size = 24, color = colors.textInverse, opacity = 1 }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...stroke(color, 2, opacity)} d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </Svg>
  );
}

export function MapPinIcon({ size = 24, color = colors.textInverse, opacity = 1 }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...stroke(color, 2, opacity)} d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" />
      <Circle {...stroke(color, 2, opacity)} cx="12" cy="10" r="3" />
    </Svg>
  );
}

export function DashboardIcon({ size = 24, color = colors.textInverse, opacity = 1 }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect {...stroke(color, 2, opacity)} x="3" y="3" width="7" height="9" rx="1" />
      <Rect {...stroke(color, 2, opacity)} x="14" y="3" width="7" height="5" rx="1" />
      <Rect {...stroke(color, 2, opacity)} x="14" y="12" width="7" height="9" rx="1" />
      <Rect {...stroke(color, 2, opacity)} x="3" y="16" width="7" height="5" rx="1" />
    </Svg>
  );
}

export function ArrowLeftIcon({ size = 16, color = colors.inkDeep }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" style={flip}>
      <Path {...stroke(color)} d="M8 3.333 3.333 8 8 12.667M3.333 8h9.334" />
    </Svg>
  );
}

/** "Symbol" in a taken dose tile: one long tick (38×38 in a 68×68 mint tile). */
export function DoseTakenIcon({ size = 38, color = colors.mintInk }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 41 42">
      <Path {...stroke(color, 2.436)} d="M1.218 22.253 13.27 39.782 39.782 1.218" />
    </Svg>
  );
}

/** "Symbol" in a pending dose tile: a clock (38×38 in a 68×68 lavender tile). */
export function DoseClockIcon({ size = 38, color = colors.primary }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 38 38">
      <Circle {...stroke(color, 2.4)} cx="19" cy="19" r="17.8" />
      <Path {...stroke(color, 2.4)} d="M19 7.6V19h9.5" />
    </Svg>
  );
}

/** "Symbol" in the "all taken" card: a double tick. */
export function DoubleCheckIcon({ size = 28, color = colors.mintInk }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 30 31">
      <Path {...stroke(color, 1.812)} d="M.906 15l5.37 9.396L18.356.906m-6.712 18.792 5.37 9.396L29.093 5.604" />
    </Svg>
  );
}

export function HeartPulseIcon({ size = 16, color = colors.alertCritical }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Path {...stroke(color)} d="M2.16 8.667h4.173l.334-.667L8 11l1.333-4.667 1 2.334h3.507M2.16 8.667c.343.48.758.918 1.173 1.333l3.672 3.555a1.333 1.333 0 0 0 2.001-.013L12.667 10c.415-.414.83-.853 1.173-1.333M2.16 8.667C1.675 7.99 1.333 7.23 1.333 6.333a3.667 3.667 0 0 1 6.394-2.45.367.367 0 0 0 .546 0 3.667 3.667 0 0 1 6.394 2.45c0 .894-.343 1.655-.828 2.334" />
    </Svg>
  );
}

export function ActivityIcon({ size = 16, color = colors.accent }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Path {...stroke(color)} d="M14.667 8h-1.653a1.333 1.333 0 0 0-1.287.974l-1.567 5.573a.167.167 0 0 1-.32 0L6.16 1.453a.167.167 0 0 0-.32 0L4.273 7.027A1.333 1.333 0 0 1 2.993 8H1.333" />
    </Svg>
  );
}

export function CircleXIcon({ size = 16, color = colors.success }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Circle {...stroke(color)} cx="8" cy="8" r="6.667" />
      <Path {...stroke(color)} d="m10 6-4 4m0-4 4 4" />
    </Svg>
  );
}

export function AlarmClockPlusIcon({ size = 16, color = colors.textInverse }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Circle {...stroke(color)} cx="8" cy="8.667" r="5.333" />
      <Path {...stroke(color)} d="M3.333 2 1.333 4m13.334 0-2-2M4.253 12.467 2.667 14m9.094-1.553L13.333 14M8 6.667v4m-2-2h4" />
    </Svg>
  );
}

/** The phone in the "Call …" buttons. */
export function PhoneIcon({ size = 24, color = colors.primary }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...stroke(color, 1.8)} d="M3.67 1 .9 3.77C-.1 12.8 11.2 24.1 20.23 23.1L23 20.33l-5.6-5.6-3 3c-4.6-2.3-6.9-4.6-8.1-8.1l3-3z" />
    </Svg>
  );
}

/** "Care connections": the three lines of the care-circle triangle. */
export function CareTriangle({ width = 181, height = 120, color = colors.accent }: { width?: number; height?: number; color?: string }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 184 123">
      <Path stroke={color} strokeWidth={3.013} fill="none" d="M70.508.894 1.212 94.796M113.492.894l69.296 93.902M14.67 121.41h154.66" />
    </Svg>
  );
}

/** message-circle (Rafiq report title, caregiver home). */
export function MessageCircleIcon({ size = 18, color = colors.primary, width = 2 }: P & { width?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 18 18">
      <Path {...stroke(color, width)} d="M2.243 12.257c.11.278.135.583.07.875l-.798 2.468a.75.75 0 0 0 .927.876l2.56-.749a1.5 1.5 0 0 1 .824.07 7.5 7.5 0 1 0-3.583-3.54" />
    </Svg>
  );
}

/** bell / bell-dot (caregiver header). The dot shows only when something is unread. */
export function BellIcon({ size = 20, color = colors.textInverse, dot = false }: P & { dot?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20">
      <Path {...stroke(color)} d="M8.556 17.5a1.667 1.667 0 0 0 2.887 0" />
      {dot ? (
        <>
          <Path {...stroke(color)} d="M9.733 1.673A5 5 0 0 0 5 6.667c0 3.749-1.176 4.963-2.282 6.105a.833.833 0 0 0 .615 1.395h13.334a.833.833 0 0 0 .616-1.395c-.687-.708-1.399-1.442-1.842-2.79" />
          <Circle {...stroke(color)} cx="15" cy="4.167" r="2.5" />
        </>
      ) : (
        <Path {...stroke(color)} d="M2.718 12.772A.833.833 0 0 0 3.333 14.167h13.334a.833.833 0 0 0 .616-1.395C16.176 11.63 15 10.416 15 6.667a5 5 0 0 0-10 0c0 3.749-1.176 4.963-2.282 6.105" />
      )}
    </Svg>
  );
}

/** Rafiq "chat" mode (Figma 05): a keyboard. */
export function KeyboardIcon({ size = 24, color = colors.textInverse }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect {...stroke(color, 1.8)} x="1" y="1" width="22" height="22" rx="1" />
      <Path {...stroke(color, 1.8)} d="M4 6.86h1.33M10.67 6.86H12M17.33 6.86h1.34M4 12h1.33M10.67 12H12M17.33 12h1.34M5.33 18.86h13.34" />
    </Svg>
  );
}

/** Read aloud (Rafiq "talk" mode and the button on every Rafiq message): a speaker.
 *  The frame's microphone is not used — there is no voice input (founder, Q4). */
export function SpeakerIcon({ size = 24, color = colors.primary }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...stroke(color, 1.8)} d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5zM16 9a5 5 0 0 1 0 6M19.4 18.4a9 9 0 0 0 0-12.8" />
    </Svg>
  );
}

/** Send a photo to Rafiq (Lucide camera). */
export function CameraIcon({ size = 22, color = colors.primary }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...stroke(color, 1.8)} d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
      <Circle {...stroke(color, 1.8)} cx="12" cy="13" r="3" />
    </Svg>
  );
}

/** Send a chat message. Flips in right-to-left. */
export function SendIcon({ size = 20, color = colors.textInverse }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" style={flip}>
      <Path {...stroke(color, 2)} d="M14.5 21.7a.5.5 0 0 0 .9 0L22 2.6a.5.5 0 0 0-.6-.6L2.3 8.6a.5.5 0 0 0 0 .9l8 3.2a2 2 0 0 1 1.1 1.1zM21.9 2.1 10.9 13.1" />
    </Svg>
  );
}

/** phone-off (Figma 04 "End Conversation"; here: stop reading aloud). */
export function PhoneOffIcon({ size = 20, color = colors.textInverse }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20">
      <Path {...stroke(color, 2)} d="M8.42 11.58a12.5 12.5 0 0 0 3.1 2.23.83.83 0 0 0 1.01-.25l.3-.39a1.67 1.67 0 0 1 1.33-.67h2.5a1.67 1.67 0 0 1 1.67 1.67v2.5a1.67 1.67 0 0 1-1.67 1.67 15 15 0 0 1-10.6-4.39M18.33 1.67 1.67 18.33M3.97 11.32a14.9 14.9 0 0 1-2.3-7.99 1.67 1.67 0 0 1 1.66-1.66h2.5A1.67 1.67 0 0 1 7.5 3.33v2.5a1.67 1.67 0 0 1-.67 1.34l-.39.29a.83.83 0 0 0-.24 1.03l.2.39" />
    </Svg>
  );
}

/** chevron-left (Rafiq header). Flips in right-to-left. */
export function ChevronLeftIcon({ size = 24, color = colors.textPrimary }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" style={flip}>
      <Path {...stroke(color, 2)} d="M15 18l-6-6 6-6" />
    </Svg>
  );
}

/** Lucide "user-round" (Figma role cards, 187:1864): head and shoulders. */
export function UserRoundIcon({ size = 32, color = colors.textInverse, opacity = 1 }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Path {...stroke(color, 2, opacity)} d="M16 17.333a6.667 6.667 0 1 0 0-13.333 6.667 6.667 0 0 0 0 13.333Zm0 0A10.667 10.667 0 0 1 26.666 28M16 17.333A10.667 10.667 0 0 0 5.334 28" />
    </Svg>
  );
}

/** Google "G" (Figma "Create an account", 187:1758), in Google's own colours. */
export function GoogleLogo({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20">
      <Path fill="#4285F4" d="M19.9894 10.1871C19.9894 9.36769 19.9214 8.76976 19.7741 8.14968H10.1992V11.848H15.8195C15.7062 12.7671 15.0943 14.1512 13.7345 15.0813L13.7155 15.2051L16.7429 17.4969L16.9526 17.5174C18.8789 15.7789 19.9894 13.2211 19.9894 10.1871" />
      <Path fill="#34A853" d="M10.1991 19.9314C12.9526 19.9314 15.2642 19.0455 16.9526 17.5175L13.7345 15.0814C12.8733 15.6682 11.7175 16.0779 10.1991 16.0779C7.5023 16.0779 5.2134 14.3395 4.39747 11.9367L4.27787 11.9466L1.12991 14.3273L1.08875 14.4392C2.76576 17.6946 6.21048 19.9314 10.1991 19.9314Z" />
      <Path fill="#FBBC05" d="M4.3976 11.9367C4.18231 11.3167 4.05771 10.6522 4.05771 9.96574C4.05771 9.27917 4.18231 8.61482 4.38627 7.99474L4.38057 7.86268L1.19316 5.44375L1.08888 5.49222C0.397698 6.84314 0.00109863 8.36016 0.00109863 9.96574C0.00109863 11.5713 0.397698 13.0883 1.08888 14.4392L4.3976 11.9367" />
      <Path fill="#EB4335" d="M10.1992 3.85336C12.1141 3.85336 13.4059 4.66168 14.1424 5.33718L17.0206 2.59107C15.2529 0.985496 12.9526 0 10.1992 0C6.2105 0 2.76578 2.23672 1.08877 5.49214L4.38616 7.99466C5.21342 5.59183 7.50232 3.85336 10.1992 3.85336" />
    </Svg>
  );
}

/** Figma "icon/rafiq-ai" (206:187): the Salem drop with Rafiq's smile. The closed tab is the
 *  outline, the open tab the filled drop with a white smile. Geometry read off the component
 *  (25 × 25, stroke 2.08: drop 15.63 × 19.27 at 4.69, 3.13; smile 5.62 × 4.17 at 9.69, 13.44). */
const RAFIQ_DROP = 'M18.01 9.12A7.81 7.81 0 1 1 7.08 8.96L11.9 3.83Q12.15 3.57 12.5 3.46L13.82 3.13L14.52 5.11L16.14 4.51L16.59 6.76L18.24 6.48L17.9 8.75Q17.88 8.98 18.01 9.12Z';
export function RafiqAiIcon({ size = 25, color = colors.tabInk, filled = false }: P & { filled?: boolean }) {
  const smile = filled ? colors.surface : color;
  return (
    <Svg width={size} height={size} viewBox="0 0 25 25">
      <Path {...stroke(color, 2.083)} d={RAFIQ_DROP} fill={filled ? color : 'none'} />
      <Path {...stroke(smile, 2.083)} d="M9.69 13.44v1.36a2.81 2.81 0 0 0 5.62 0v-1.36" strokeLinecap="round" />
      <Path fill={smile} d="M7.71 13.44V12.97a1.51 1.51 0 0 1 3.02 0v1.2H8.854Q8.53 13.44 7.71 13.44Z" />
    </Svg>
  );
}

/** The tab bar's Profile icon: Lucide "user-round" drawn 34 × 30 (Main navigation, 199:145). */
export function ProfileTabIcon({ width = 34, height = 30, color = colors.tabInk }: { width?: number; height?: number; color?: string }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 24 24" preserveAspectRatio="none">
      <Circle {...stroke(color, 1.6)} cx="12" cy="8" r="5" />
      <Path {...stroke(color, 1.6)} d="M20 21a8 8 0 0 0-16 0" />
    </Svg>
  );
}

// ---- Profile settings (199:395) and Language and accessibility (199:694). Lucide shapes.
const L24 = ({ size = 20, color = colors.navyInk, children }: P & { children: ReactNode }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" color={color}>{children}</Svg>
);
export const LanguagesIcon = ({ size, color = colors.navyInk }: P) => (
  <L24 size={size}><Path {...stroke(color)} d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6" /></L24>
);
export const ShieldCheckIcon = ({ size, color = colors.navyInk }: P) => (
  <L24 size={size}><Path {...stroke(color)} d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM9 12l2 2 4-4" /></L24>
);
export const SparkleIcon = ({ size, color = colors.navyInk }: P) => (
  <L24 size={size}><Path {...stroke(color)} d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" /></L24>
);
export const ContrastIcon = ({ size, color = colors.navyInk }: P) => (
  <L24 size={size}><Circle {...stroke(color)} cx="12" cy="12" r="10" /><Path {...stroke(color)} d="M12 2v20M12 7.5l7.6 2M12 12.5l9.5 2M12 17.5l6 1.6" /></L24>
);
export const SpeechBarsIcon = ({ size, color = colors.navyInk }: P) => (
  <L24 size={size}><Path {...stroke(color)} d="M22 3H2v14h3v5l5-5h12zM8 8v4M12 7v6M16 8v4" /></L24>
);
/** The Salem band as the frames draw it: a wide face on its strap. */
export function BandIcon({ size = 20, color = colors.navyInk, width = 2 }: P & { width?: number }) {
  return (
    <Svg width={size} height={size * 0.8} viewBox="0 0 24 19.2">
      <Rect {...stroke(color, width)} x="1.5" y="1.5" width="21" height="11.5" rx="1.6" />
      <Path {...stroke(color, width)} d="M12 4v3.2l4.2 1.6M5.2 13l1.8 4.7h10L18.8 13" />
    </Svg>
  );
}
/** The rounded-square back button's arrow (187:832, 199:395): a thin line with a tall head. */
export function ThinArrowLeft({ color = colors.navyInk }: P) {
  return (
    <Svg width={22} height={20} viewBox="0 0 22 20" style={flip}>
      <Path {...stroke(color, 1.5)} d="M21 10H1M10 1 1 10l9 9" />
    </Svg>
  );
}

/** The rows' arrow, pointing the way the frame draws it. */
export function RowArrow({ color = colors.slateInk }: P) {
  return (
    <Svg width={20} height={19} viewBox="0 0 20 19">
      <Path {...stroke(color, 1.6)} d="M19.2 1 1 9.5l18.2 8.5" />
    </Svg>
  );
}
