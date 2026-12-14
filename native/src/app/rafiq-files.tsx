// Lab results and X-rays sent to Rafiq (D2). The elder sees their own; a family member
// with the health permission sees them only when the elder turned on "Let my family see
// the lab tests and X-rays I send" (RLS: _rafiq_shared_with_me(elder, 'images')).
// Doctors never (same rule). Each entry: the date, Rafiq's careful summary (never a
// diagnosis, never "normal") and the photo itself, through a short-lived signed link.
import { useQuery } from '@tanstack/react-query';
import { ActivityIndicator, Image, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { FieldScreen, SubHeader } from '@/components/dashboard';
import { useLocalSearchParams } from '@/navigation/router';
import { supabase } from '@/lib/supabase';
import { formatTime, getLocale } from '@/lib/i18n';
import { useAuthStore } from '@/stores/authStore';
import { colors, fonts, space, type } from '@/theme/tokens';

type FileRow = { id: string; kind: 'lab' | 'xray' | 'document'; image_path: string; summary_en: string | null; summary_ar: string | null; created_at: string };

export default function RafiqFiles() {
  const { elderId } = useLocalSearchParams<{ elderId?: string }>();
  const me = useAuthStore((s) => s.user?.id);
  const elder = elderId ?? me;
  const ar = getLocale() === 'ar';

  const files = useQuery({
    queryKey: ['rafiq-files', elder],
    enabled: !!elder,
    queryFn: async () => {
      const { data, error } = await supabase.from('rafiq_medical_files')
        .select('id, kind, image_path, summary_en, summary_ar, created_at')
        .eq('elder_id', elder!).order('created_at', { ascending: false }).limit(30);
      if (error) throw error;
      const rows = (data ?? []) as FileRow[];
      const signed = rows.length
        ? await supabase.storage.from('rafiq-images').createSignedUrls(rows.map((r) => r.image_path), 600)
        : { data: [] };
      const urls = new Map((signed.data ?? []).map((s) => [s.path, s.signedUrl]));
      return rows.map((r) => ({ ...r, url: urls.get(r.image_path) ?? null }));
    },
  });

  const title = ar ? 'التحاليل والأشعة' : 'Lab results & X-rays';
  return (
    <FieldScreen>
      <SubHeader title={title} />
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={[styles.note, ar && styles.rtl]}>
          {ar
            ? 'رفيق مش دكتور: ده مش تشخيص. راجعوا كل نتيجة مع الدكتور.'
            : 'Rafiq is not a doctor: this is not a diagnosis. Go over every result with the doctor.'}
        </Text>
        {files.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
        {files.isError ? <Text style={styles.note}>{ar ? 'مقدرناش نحمّل الملفات. جرّب تاني.' : "Couldn't load the files. Please try again."}</Text> : null}
        {files.data && !files.data.length ? (
          <Text style={[styles.note, ar && styles.rtl]}>{ar ? 'مفيش تحاليل أو أشعة لسه، أو مش متشاركة.' : 'No lab results or X-rays yet, or they are not shared.'}</Text>
        ) : null}
        {(files.data ?? []).map((f) => (
          <View key={f.id} style={styles.card}>
            <Text style={[styles.h, ar && styles.rtl]}>
              {f.kind === 'xray' ? (ar ? 'أشعة' : 'X-ray') : f.kind === 'document' ? (ar ? 'ورقة طبية' : 'Medical paper') : (ar ? 'تحليل' : 'Lab result')} · {new Date(f.created_at).toLocaleDateString(ar ? 'ar-EG' : 'en-GB')} {formatTime(new Date(f.created_at))}
            </Text>
            <Text style={[styles.p, ar && styles.rtl]}>{(ar ? f.summary_ar : f.summary_en) ?? f.summary_en ?? ''}</Text>
            {f.url ? <Image source={{ uri: f.url }} style={styles.img} resizeMode="contain" accessibilityIgnoresInvertColors /> : null}
          </View>
        ))}
      </ScrollView>
    </FieldScreen>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.m, paddingBottom: space.xxl, gap: space.m },
  note: { ...type.body, color: colors.textSecondary },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: space.l, gap: space.s },
  h: { ...type.subtitle, color: colors.textPrimary },
  p: { ...type.body, color: colors.textPrimary, lineHeight: 24 },
  img: { width: '100%', height: 320, borderRadius: 12, backgroundColor: colors.divider },
  rtl: { textAlign: 'right', writingDirection: 'rtl', fontFamily: fonts.arabicBody },
});
