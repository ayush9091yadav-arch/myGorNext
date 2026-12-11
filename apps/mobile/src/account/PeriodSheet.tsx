import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { formatDmy, rangeLabel } from '@mygronext/shared';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import {
  maskDmy,
  parseDmy,
  periodBounds,
  periodChoices,
  typedPeriodProblem,
  type Range,
  type Until,
} from './model';
import { Chip } from './ui';
import { pressedFx } from '../ui/ds';

export interface PeriodSheetViewProps {
  value: Range;
  open: boolean;
  choices: readonly { label: string; range: Range }[];
  /** The typed fields, as dd-mm-yyyy (or part of it). */
  from: string;
  to: string;
  /** The first day a period may start, for the hint. */
  min: string;
  problem: string;
  onToggle(): void;
  onPreset(r: Range): void;
  onFrom(text: string): void;
  onTo(text: string): void;
  onCancel(): void;
  onApply(): void;
}

/**
 * The period control (Ruling 212), laid out without state so it can be tested: the period as a
 * button, and when open, in place under it, the presets, two typed date fields (dd-mm-yyyy on the
 * number pad), the window hint, the problem and Cancel / Apply.
 */
export function PeriodSheetView(p: PeriodSheetViewProps) {
  const label = rangeLabel(p.value);
  const fromIso = parseDmy(p.from);
  const toIso = parseDmy(p.to);
  return (
    <View style={ps.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Period, ${label}. ${p.open ? 'Close' : 'Change'}`}
        accessibilityState={{ expanded: p.open }}
        onPress={p.onToggle}
        style={({ pressed }) => [ps.btn, pressed && pressedFx]}
      >
        <Icon name="calendar" size={18} color={t.ink700} />
        <Text style={ps.btnText}>{label}</Text>
        <Text style={ps.btnLink}>{p.open ? 'Close' : 'Change'}</Text>
      </Pressable>
      {p.open && (
        <View style={ps.sheet} accessibilityLabel="Choose dates">
          <View style={ps.presets}>
            {p.choices.map((c) => (
              <Chip
                key={c.label}
                label={c.label}
                on={fromIso === c.range.from && toIso === c.range.to}
                onPress={() => p.onPreset(c.range)}
              />
            ))}
          </View>
          <View style={ps.fields}>
            <View style={ps.field}>
              <Text style={ps.fieldLabel}>From</Text>
              <TextInput
                value={p.from}
                onChangeText={p.onFrom}
                keyboardType="number-pad"
                placeholder="dd-mm-yyyy"
                placeholderTextColor={t.ink500}
                maxLength={10}
                accessibilityLabel="From, dd-mm-yyyy"
                style={[ps.input, p.problem !== '' && ps.inputBad]}
              />
            </View>
            <View style={ps.field}>
              <Text style={ps.fieldLabel}>To</Text>
              <TextInput
                value={p.to}
                onChangeText={p.onTo}
                keyboardType="number-pad"
                placeholder="dd-mm-yyyy"
                placeholderTextColor={t.ink500}
                maxLength={10}
                accessibilityLabel="To, dd-mm-yyyy"
                style={[ps.input, p.problem !== '' && ps.inputBad]}
              />
            </View>
          </View>
          <Text style={ps.hint}>Dates go back to {formatDmy(p.min)}.</Text>
          {p.problem !== '' && (
            <Text style={ps.bad} accessibilityRole="alert">
              {p.problem}
            </Text>
          )}
          <View style={ps.acts}>
            <Pressable
              accessibilityRole="button"
              onPress={p.onCancel}
              style={({ pressed }) => [ps.cancel, pressed && pressedFx]}
            >
              <Text style={ps.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={p.onApply}
              style={({ pressed }) => [ps.apply, pressed && pressedFx]}
            >
              <Text style={ps.applyText}>Apply</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * The Documents' (until today) period picker (until yesterday is kept for a page that needs it): presets held inside
 * the window, or two typed days checked with the web's words; no native date picker.
 */
export function PeriodPicker({
  value,
  onChange,
  today,
  until,
}: {
  value: Range;
  onChange: (r: Range) => void;
  today: string;
  until: Until;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applying, setApplying] = useState(false);
  const { min } = periodBounds(today, until);
  const problem = typedPeriodProblem(from, to, today, until, applying);

  const show = () => {
    setFrom(formatDmy(value.from));
    setTo(formatDmy(value.to));
    setApplying(false);
    setOpen(true);
  };
  const apply = () => {
    setApplying(true);
    if (typedPeriodProblem(from, to, today, until, true) !== '') return;
    const f = parseDmy(from);
    const e = parseDmy(to);
    if (!f || !e) return;
    onChange({ from: f, to: e });
    setOpen(false);
  };

  return (
    <PeriodSheetView
      value={value}
      open={open}
      choices={periodChoices(today, until)}
      from={from}
      to={to}
      min={min}
      problem={problem}
      onToggle={() => (open ? setOpen(false) : show())}
      onPreset={(x) => {
        setFrom(formatDmy(x.from));
        setTo(formatDmy(x.to));
        setApplying(false);
      }}
      onFrom={(x) => {
        setFrom(maskDmy(x));
        setApplying(false);
      }}
      onTo={(x) => {
        setTo(maskDmy(x));
        setApplying(false);
      }}
      onCancel={() => setOpen(false)}
      onApply={apply}
    />
  );
}

const ps = StyleSheet.create({
  wrap: { backgroundColor: t.surface, paddingHorizontal: 16, paddingBottom: 8 },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.tile,
    backgroundColor: t.surface,
  },
  btnText: { flex: 1, fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  btnLink: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  sheet: {
    gap: 12,
    marginTop: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fields: { flexDirection: 'row', gap: 12 },
  field: { flex: 1, gap: 4 },
  fieldLabel: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  input: {
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.tile,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    // Ruling 422 (e): no tabular figures on text with hyphens (Inter's is digit-wide)
  },
  inputBad: { borderColor: t.red700 },
  hint: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
  acts: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  cancel: { minHeight: TARGET, paddingHorizontal: 14, justifyContent: 'center' },
  cancelText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.link },
  apply: {
    minHeight: TARGET,
    paddingHorizontal: 22,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
});
