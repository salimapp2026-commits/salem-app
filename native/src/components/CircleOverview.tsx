// Caregiver Care Circle, top of Figma 187:1021: back · wordmark · "Your elder's care circle" ·
// status badges · members card (Owner / Family / Doctor rows) · "The elder, family and doctor
// in one place" · Message Dr. … · Invite a member. The caregiver screen keeps its own
// management cards (roles, remove, invites) under this.
import { Feather } from '@react-native-vector-icons/feather';
import { Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { Text } from '@/components/Text';
import { FrameHeader } from '@/components/FrameHeader';
import { formatClock, t, tf } from '@/lib/i18n';
import { colors, fontFor } from '@/theme/tokens';

export type OverviewMember = {
  user_id: string;
  member_role: 'primary_caretaker' | 'family' | 'doctor';
  name: string | null;
  can_read_health: boolean | null;
  can_read_location: boolean | null;
};

/** What a family member sees, in the frame's words: "Medication, readings, and help requests". */
export function familySees(m: Pick<OverviewMember, 'can_read_health' | 'can_read_location'>): string {
  const parts = [t('co.meds'), m.can_read_health ? t('co.readings') : null, m.can_read_location ? t('co.location') : null, t('co.help')]
    .filter(Boolean) as string[];
  const last = parts.pop()!;
  return parts.length ? tf('co.list', { first: parts.join(', '), last }) : last;
}

export function CircleOverview({ elderName, pronoun, members, myId, updatedAt, onBack, onMessageDoctor, onInvite, messaging }: {
  elderName: string;
  /** "his" / "her" / "their" from the elder's profile. */
  pronoun: string;
  members: OverviewMember[];
  myId: string | undefined;
  updatedAt: number | null;
  onBack: () => void;
  onMessageDoctor: (doctorId: string) => void;
  onInvite: () => void;
  messaging?: boolean;
}) {
  const family = members.filter((m) => m.member_role !== 'doctor');
  const doctor = members.find((m) => m.member_role === 'doctor');
  const anyShared = family.some((m) => m.can_read_health || m.can_read_location);
  return (
    <View>
      <FrameHeader size="large" onBack={onBack} />
      <Text style={styles.title} accessibilityRole="header">{t('co.title')}</Text>

      <View style={styles.badges}>
        {updatedAt ? (
          <View style={[styles.badge, { backgroundColor: '#f5f7ff' }]}>
            <Text style={[styles.badgeText, { color: SLATE }]}>{tf('ec.updatedAt', { time: formatClock(updatedAt) })}</Text>
          </View>
        ) : <View />}
        <View style={[styles.badge, { backgroundColor: LAV }]}>
          <Text style={[styles.badgeText, { color: NAVY }]}>
            {tf('ec.members', { n: members.length + 1 })} · {anyShared ? t('ec.sharingOn') : t('ec.sharingOff')}
          </Text>
        </View>
      </View>

      <MembersCard elderName={elderName} pronoun={pronoun} members={members} myId={myId} />

      <View style={styles.caption}><Text style={styles.captionText}>{t('co.caption')}</Text></View>

      {doctor ? (
        <Pressable onPress={() => onMessageDoctor(doctor.user_id)} disabled={messaging}
          style={({ pressed }) => [styles.action, styles.actionLight, (pressed || messaging) && styles.pressed]} accessibilityRole="button">
          <Text style={[styles.actionText, { color: NAVY }]}>{tf('co.messageDr', { name: doctorShort(doctor.name) })}</Text>
          <Feather name="message-circle" size={22} color={NAVY} />
        </Pressable>
      ) : null}
      <Pressable onPress={onInvite} style={({ pressed }) => [styles.action, styles.actionNavy, !doctor && { marginTop: 32 }, pressed && styles.pressed]} accessibilityRole="button">
        <Text style={[styles.actionText, { color: colors.surface }]}>{t('ec.invite')}</Text>
        <Feather name="user-plus" size={20} color={colors.surface} />
      </Pressable>
    </View>
  );
}

/** The members list: Owner, Family and Doctor rows. The caregiver circle (187:1021) and, since
 *  14 Dec, the elder's own circle (187:780) draw the same card. "· You" marks the reader. */
export function MembersCard({ elderName, pronoun, members, myId, elderIsMe, style }: {
  elderName: string;
  pronoun?: string;
  members: OverviewMember[];
  myId: string | undefined;
  /** The elder is reading their own circle. */
  elderIsMe?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const nameOf = (m: OverviewMember, fallback: string) => {
    const n = m.name?.trim() || fallback;
    return m.user_id === myId ? `${n} · ${t('co.you')}` : n;
  };
  return (
    <View style={[styles.card, style]}>
      <Row label={t('co.owner')} name={elderIsMe ? `${elderName} · ${t('co.you')}` : elderName} sub={elderIsMe ? t('co.ownerSubMe') : tf('co.ownerSub', { his: pronoun ?? t('hr.their') })} icon="user" />
      {members.filter((m) => m.member_role !== 'doctor').map((m) => (
        <Row key={m.user_id} label={t('co.family')} name={nameOf(m, t('co.familyMember'))} sub={familySees(m)} icon="users" />
      ))}
      {members.filter((m) => m.member_role === 'doctor').map((m) => (
        <Row key={m.user_id} label={t('co.doctor')} name={nameOf(m, t('co.doctor'))} sub={t('co.doctorSub')} icon="activity" />
      ))}
    </View>
  );
}

/** "Dr. Laila Mansour" → "Dr. Laila"; "Laila Mansour" → "Dr. Laila". */
export function doctorShort(name: string | null): string {
  const words = (name ?? '').trim().replace(/^(dr\.?|د\.?)\s*/i, '').split(/\s+/).filter(Boolean);
  return words[0] ? `${t('co.dr')} ${words[0]}` : t('co.doctor');
}

function Row({ label, name, sub, icon }: { label: string; name: string; sub: string; icon: React.ComponentProps<typeof Feather>['name'] }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.rowText}>
        <Text style={styles.rowName}>{name}</Text>
        <Text style={styles.rowSub}>{sub}</Text>
      </View>
      <View style={styles.rowIcon}><Feather name={icon} size={18} color={NAVY} /></View>
    </View>
  );
}

const NAVY = '#1a237e';
const SLATE = '#4c5671';
const LAV = '#e8eaf6';

const styles = StyleSheet.create({
  pressed: { opacity: 0.85 },
  // Frame 187:1021: title Inter 700 32/1.6 at (20, 192); badges at (20, 260) w352 space-between.
  title: { marginLeft: 20, marginTop: 59, fontFamily: fontFor(700), fontSize: 32, lineHeight: 51, color: colors.textInverse, textAlign: 'left' },
  badges: { flexDirection: 'row', justifyContent: 'space-between', marginLeft: 20, marginRight: 21, marginTop: 17, flexWrap: 'wrap', rowGap: 8 },
  badge: { borderRadius: 100, paddingHorizontal: 12, paddingVertical: 4 },
  badgeText: { fontFamily: fontFor(600), fontSize: 11, lineHeight: 18 },
  // Members card white r16 p20 gap12 at (23, 312) w343.
  card: { marginTop: 26, marginLeft: 23, marginRight: 27, backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12 },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14 },
  rowLabel: { fontFamily: fontFor(400), fontSize: 13, color: NAVY, minWidth: 40, textAlign: 'left' },
  rowText: { flex: 1, gap: 2 },
  rowName: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 28, color: '#151934', textAlign: 'left' },
  rowSub: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: SLATE, textAlign: 'left' },
  rowIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: LAV, alignItems: 'center', justifyContent: 'center' },
  // Caption pill white r24 p8 w358 centred, 61 under the card.
  caption: { marginTop: 41, marginHorizontal: 17.5, backgroundColor: colors.surface, borderRadius: 24, padding: 8 },
  captionText: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: NAVY, textAlign: 'center' },
  // Actions r16 minh60 px18 py10 gap10, 600 17: Message Dr. (lavender, w340), Invite (navy, w336).
  action: { minHeight: 60, borderRadius: 16, paddingHorizontal: 18, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  actionLight: { marginTop: 49, marginHorizontal: 26.5, backgroundColor: LAV },
  actionNavy: { marginTop: 20, marginHorizontal: 28.5, backgroundColor: NAVY },
  actionText: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 27 },
});
