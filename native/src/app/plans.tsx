// Subscription plans — laid out to the "Choose Your Plan" frame in the
// "Salem UI UX" Figma: indigo field, white back button + wordmark, a segmented
// FREE / PREMIUM / VIP switch, and a white plan card with price, feature list
// and a CTA.
//
// Selecting a plan records it on public.subscriptions. Taking money is NOT
// wired: on iOS a paid plan must go through Apple's in-app purchase, which
// needs a paid developer account and a billing SDK. Until then the paid tiers
// register interest and surface a clear "not yet available" notice rather than
// pretending to charge.
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@react-native-vector-icons/feather';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { safeBack } from '@/lib/nav';
import { useRouter } from '@/navigation/router';
import { t } from '@/lib/i18n';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { colors, fontFor } from '@/theme/tokens';
import { getCountry, getTimeZone } from 'react-native-localize';
import { currencyFor, formatPlanPrice } from '@/lib/planPrice';

// DB enum public.subscription_plan is (free, family, premium). The design names
// the tiers FREE / PREMIUM / VIP, so the middle and top tiers map onto the
// existing enum values rather than requiring a migration.
type PlanKey = 'free' | 'family' | 'premium';

type Plan = {
  key: PlanKey;
  tab: string;
  name: string;
  period: string;
  cta: string;
  features: string[];
};

// Figma 187:2249 / 187:2326 / 187:2403 (Dec 2026): feature lines as the frames. Prices by
// country (lib/planPrice): in Egypt EGP 0 / 199 / 349, elsewhere $0 / $4.9 / $9.9.
// The AI-token lines describe the plans as designed; Rafiq doesn't count tokens yet.
const PLANS: Plan[] = [
  {
    key: 'free',
    tab: 'FREE',
    name: 'FREE',
    period: '/month',
    cta: 'Get Free',
    features: ['1 Caregiver', 'Limited storage for vital signs', 'Limited AI', 'Monthly AI token update', 'No GPS tracking'],
  },
  {
    key: 'family',
    tab: 'PREMIUM',
    name: 'PREMIUM',
    period: '/month',
    cta: 'Subscribe Now',
    features: ['2–3 Caregivers', 'Unlimited storage for vital signs', 'AI features included', 'Weekly AI token update', 'Live location tracking'],
  },
  {
    key: 'premium',
    tab: 'VIP',
    name: 'VIP',
    period: '/month',
    cta: 'Go VIP',
    features: ['Unlimited caregivers', 'Unlimited storage for vital signs', 'Unlimited AI', '3-day AI token update', 'All premium features'],
  },
];

export default function Plans() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id);
  // The caregiver pays, never the elder (Adam, 14 Dec 2026): the elder only reads the plans.
  const elder = useAuthStore((s) => s.role) === 'elder';
  const qc = useQueryClient();
  const [tab, setTab] = useState<PlanKey>('free');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const plan = useMemo(() => PLANS.find((p) => p.key === tab)!, [tab]);
  const currency = useMemo(() => {
    try { return currencyFor({ timeZone: getTimeZone(), country: getCountry() }); } catch { return 'USD' as const; }
  }, []);

  const current = useQuery({
    queryKey: ['subscription', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('subscriptions')
        .select('plan, status')
        .eq('owner_id', userId!)
        .maybeSingle();
      if (error) throw error;
      return (data as { plan: PlanKey; status: string } | null) ?? null;
    },
  });

  const choose = async () => {
    if (!userId || busy) return;
    setNotice(null);

    if (plan.key !== 'free') {
      // Paid plans go to "Choose Your Payment Method" (187:2481); no charge is wired yet.
      router.push({ pathname: '/payment', params: { plan: plan.key } });
      return;
    }

    setBusy(true);
    const { error } = await supabase.from('subscriptions').upsert(
      { owner_id: userId, plan: 'free', status: 'active' },
      { onConflict: 'owner_id' },
    );
    setBusy(false);
    if (error) {
      setNotice(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ['subscription', userId] });
    setNotice('Your free plan is active.');
  };

  const isCurrent = current.data?.plan === plan.key;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={safeBack} style={styles.back} accessibilityLabel="Back">
          <Feather name="arrow-left" size={16} color="#0f172a" />
        </Pressable>
        <Image
          source={require('@/assets/brand/wordmark-white.png')}
          style={styles.wordmark}
          resizeMode="contain"
          accessibilityLabel="Salem"
        />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <Text style={styles.heroTitle}>Choose Your Plan</Text>
          <Text style={styles.heroSub}>
            Select the perfect plan for your caregiving needs
          </Text>
        </View>

        {/* Segmented FREE / PREMIUM / VIP switch: three pills overlapping by 10 */}
        <View style={styles.segment}>
          {PLANS.map((p, i) => {
            const on = p.key === tab;
            return (
              <Pressable
                key={p.key}
                onPress={() => {
                  setTab(p.key);
                  setNotice(null);
                }}
                style={[styles.segmentItem, i < PLANS.length - 1 && { marginRight: -10 }, p.key === 'family' && { width: 90 }, on && styles.segmentItemOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.segmentText, on && styles.segmentTextOn]}>
                  {p.tab}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Plan card */}
        <View style={styles.card}>
          <Text style={styles.planName}>{plan.name}</Text>
          <View style={styles.priceRow}>
            <Text style={styles.price}>{formatPlanPrice(plan.key, currency)}</Text>
            <Text style={styles.period}>{plan.period}</Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.features}>
            {plan.features.map((f) => (
              <View key={f} style={styles.featureRow}>
                <View style={styles.check}>
                  <Feather name="check" size={10} color="#5f5af6" />
                </View>
                <Text style={styles.featureText}>{f}</Text>
              </View>
            ))}
          </View>

          {elder ? <Text style={styles.notice}>{t('pay.caregiverOnly')}</Text> : <Pressable
            onPress={choose}
            disabled={busy || isCurrent}
            style={({ pressed }) => [
              styles.cta,
              (busy || isCurrent) && styles.ctaDisabled,
              pressed && { opacity: 0.92 },
            ]}
            accessibilityRole="button"
          >
            {busy ? (
              <ActivityIndicator color={colors.textInverse} />
            ) : (
              <Text style={styles.ctaLabel}>
                {isCurrent ? 'Your current plan' : plan.cta}
              </Text>
            )}
          </Pressable>}

          {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#261cc1' },
  // Back 40 white round at (19, 95); wordmark 229 × 83 at (90, 67) (status bar 32 in the frames).
  topBar: { height: 101, marginTop: 20 },
  back: {
    position: 'absolute', left: 19, top: 28, width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 4 }, elevation: 1,
  },
  wordmark: { position: 'absolute', left: '50%', marginLeft: -106.5, top: 0, width: 229, height: 83 },

  scroll: { paddingBottom: 24 },

  // "Choose Your Plan" (187:2403): 28 bold white, the line 15 under it.
  hero: { gap: 8, marginTop: 4, alignItems: 'center' },
  heroTitle: { fontFamily: fontFor(700), fontSize: 26, lineHeight: 34, color: '#ffffff', textAlign: 'center' },
  heroSub: { fontFamily: fontFor(400), fontSize: 15, lineHeight: 21, color: '#ffffff', textAlign: 'center' },

  // Toggle #f5f5f5 p4 r20 h40 w276, centred; pills px16 py6 r16, 13/600 white, #08f / active #261cc1.
  segment: {
    flexDirection: 'row', alignSelf: 'center', alignItems: 'center', justifyContent: 'center',
    width: 276, height: 40, marginTop: 18, backgroundColor: '#f5f5f5', borderRadius: 20, padding: 4,
  },
  segmentItem: { height: 28, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center', borderRadius: 16, backgroundColor: '#0088ff' },
  segmentItemOn: { backgroundColor: '#261cc1', zIndex: 1 },
  segmentText: { fontFamily: fontFor(600), fontSize: 13, color: '#ffffff' },
  segmentTextOn: { color: '#ffffff' },

  // Card white r24 p24 gap24 w354 at x19, 16 under the toggle; 1 px #e2e8f0.
  card: {
    marginTop: 16, marginHorizontal: 19.5, backgroundColor: '#ffffff', borderRadius: 24, padding: 24, paddingBottom: 14,
    borderWidth: 1, borderColor: '#e2e8f0',
  },
  planName: { fontFamily: fontFor(700), fontSize: 14, color: '#5f5af6', textTransform: 'uppercase' },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2, marginTop: 4 },
  price: { fontFamily: fontFor(700), fontSize: 32, color: '#1e1b4b' },
  period: { fontFamily: fontFor(400), fontSize: 15, color: '#64748b' },
  divider: { height: 1, backgroundColor: '#e2e8f0', marginVertical: 24 },
  features: { gap: 12 },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  check: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#eeedff', alignItems: 'center', justifyContent: 'center' },
  featureText: { flex: 1, fontFamily: fontFor(400), fontSize: 14, color: '#1e1b4b', textAlign: 'left' },
  cta: { marginTop: 24, minHeight: 48, borderRadius: 14, backgroundColor: '#261cc1', alignItems: 'center', justifyContent: 'center' },
  ctaDisabled: { opacity: 0.55 },
  ctaLabel: { fontFamily: fontFor(600), fontSize: 15, color: '#ffffff' },
  notice: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 20, color: '#4c5671', textAlign: 'center', marginTop: 12 },
});
