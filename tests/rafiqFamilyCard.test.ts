// The caregiver's Rafiq chat card: only what the elder shared, never chat words.
import { describe, expect, it } from 'vitest';
import { type Summary, familyCard } from '../native/src/lib/rafiqChat/familyCard';

const base: Summary = { chat_enabled: true, mood_shared: true, images_shared: false, concern: null, plans: [], files: null };

describe('familyCard', () => {
  it('hidden when Rafiq chat is off or the summary failed', () => {
    expect(familyCard(null, false, 'Ahmed', 'en')).toEqual({ show: false });
    expect(familyCard({ ...base, chat_enabled: false }, false, 'Ahmed', 'en')).toEqual({ show: false });
  });
  it('plans: activity + done / skipped / open, at most 5, no description', () => {
    const c = familyCard({ ...base, plans: [
      { activity: 'walk', status: 'done', due_at: 'x' }, { activity: 'cook', status: 'skipped', due_at: 'x' },
      { activity: 'doctor', status: 'pending', due_at: 'x' }, { activity: 'weird', status: 'asked', due_at: 'x' },
      { activity: 'visit', status: 'done', due_at: 'x' }, { activity: 'walk', status: 'done', due_at: 'x' },
    ] }, false, 'Ahmed', 'en');
    expect(c.show && c.plans).toEqual([
      { label: 'A walk', mark: '✔' }, { label: 'Cooking', mark: '✕' }, { label: 'Doctor visit', mark: '•' },
      { label: 'A plan', mark: '•' }, { label: 'A visit', mark: '✔' },
    ]);
  });
  it('concern: gentle, "not a diagnosis", never a diagnosis word; only with mood sharing', () => {
    const on = familyCard({ ...base, concern: { status: 'open', started_on: '2026-12-01' } }, false, 'Ahmed', 'ar');
    expect(on.show && on.concern).toContain('ده مش تشخيص');
    expect(on.show && on.concern).not.toMatch(/اكتئاب|depress/i);
    const off = familyCard({ ...base, mood_shared: false, concern: { status: 'open', started_on: null }, plans: [{ activity: 'walk', status: 'done', due_at: 'x' }] }, false, 'Ahmed', 'en');
    expect(off.show && [off.concern, off.plans.length]).toEqual([null, 0]);
    expect(off.show && off.note).toBe('Ahmed uses Rafiq chat and keeps it private.');
    expect(familyCard({ ...base, concern: { status: 'closed', started_on: null } }, false, 'A', 'en')).toMatchObject({ concern: null });
  });
  it('urgent banner when a chat alert is still open', () => {
    expect(familyCard(base, true, 'Ahmed', 'en')).toMatchObject({ urgent: 'Rafiq raised an urgent alert for Ahmed. Open Alerts.' });
    expect(familyCard({ ...base, mood_shared: false }, true, 'أحمد', 'ar')).toMatchObject({ urgent: 'رفيق بعت تنبيه عاجل عن أحمد. افتح التنبيهات.' });
  });
  it('files only with image sharing', () => {
    expect(familyCard({ ...base, images_shared: true, files: [{ kind: 'lab' }, { kind: 'xray' }] }, false, 'A', 'en')).toMatchObject({ files: '2 lab reports / X-rays shared' });
    expect(familyCard({ ...base, images_shared: false, files: [{ kind: 'lab' }] }, false, 'A', 'en')).toMatchObject({ files: null });
  });
  it('nothing shared yet → a quiet line, not an empty card', () => {
    expect(familyCard(base, false, 'A', 'ar')).toMatchObject({ note: 'مفيش جديد من رفيق الأسبوع ده.' });
  });
});
