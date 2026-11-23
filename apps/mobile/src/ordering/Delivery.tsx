import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  branchText,
  collectorText,
  pickupDayChip,
  pickupLine,
  type DeliveryDraft,
  type PickupOptions,
  type PickupView,
} from '@mygronext/shared';
import { fontFamily, r, t, TARGET } from '../theme';
import { o } from './ui';

/**
 * Ruling 402, hook-free: "How do you want it?" Delivery to my shop (the default; the SAP
 * addresses as before, passed as children) or I'll collect: a branch, a day chip, a time chip,
 * and optionally who collects. The choice is the order draft (memory, per firm).
 */
export function DeliveryChoiceView({
  draft,
  onDraft,
  options,
  optionsError = false,
  disabled,
  now,
  children,
}: {
  draft: DeliveryDraft;
  onDraft: (d: DeliveryDraft) => void;
  /** null while it is read. */
  options: PickupOptions | null;
  optionsError?: boolean;
  disabled: boolean;
  now: number;
  children: ReactNode;
}) {
  const set = (patch: Partial<DeliveryDraft>) => onDraft({ ...draft, ...patch });
  const pickup = draft.fulfilment === 'pickup';
  const day = options?.days.find((d) => d.date === draft.date);
  return (
    <View style={d.wrap}>
      <Text style={o.h2} accessibilityRole="header">
        How do you want it?
      </Text>
      <View accessibilityLabel="How do you want it?" style={d.how}>
        {(
          [
            ['delivery', 'Delivery to my shop', 'GroNext delivers to your address'],
            ['pickup', "I'll collect", 'Pick it up at a GroNext branch'],
          ] as const
        ).map(([v, title, sub]) => {
          const on = draft.fulfilment === v;
          return (
            <Pressable
              key={v}
              accessibilityRole="radio"
              accessibilityLabel={title}
              accessibilityState={{ checked: on, disabled }}
              disabled={disabled}
              onPress={() => set({ fulfilment: v })}
              style={[d.opt, on && d.optOn]}
            >
              <View style={[d.radio, on && d.radioOn]}>{on && <View style={d.dot} />}</View>
              <View style={o.grow}>
                <Text style={d.optTitle}>{title}</Text>
                <Text style={o.sub}>{sub}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      {!pickup && children}

      {pickup && options === null && (
        <Text style={o.sub}>
          {optionsError
            ? 'Pickup times could not be read. Check your connection.'
            : 'Getting pickup times…'}
        </Text>
      )}

      {pickup && options !== null && (
        <>
          <Text style={d.label}>Branch</Text>
          <View accessibilityLabel="Branch" style={d.list}>
            {options.branches.map((b) => {
              const on = draft.branch === b.code;
              return (
                <Pressable
                  key={b.code}
                  accessibilityRole="radio"
                  accessibilityLabel={branchText(b.name)}
                  accessibilityState={{ checked: on, disabled }}
                  disabled={disabled}
                  onPress={() => set({ branch: b.code })}
                  style={[d.opt, on && d.optOn]}
                >
                  <View style={[d.radio, on && d.radioOn]}>{on && <View style={d.dot} />}</View>
                  <Text style={d.optTitle}>{branchText(b.name)}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={d.label}>Day</Text>
          {options.days.length === 0 ? (
            <Text style={o.sub}>No pickup days are open this week. Choose delivery.</Text>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityLabel="Day"
              contentContainerStyle={d.days}
            >
              {options.days.map((x) => {
                const c = pickupDayChip(x.date, now);
                const on = draft.date === x.date;
                return (
                  <Pressable
                    key={x.date}
                    accessibilityRole="radio"
                    accessibilityLabel={`${c.top} ${c.bottom}`}
                    accessibilityState={{ checked: on, disabled }}
                    disabled={disabled}
                    onPress={() =>
                      set({
                        date: x.date,
                        slot: x.slots.some((s) => s.code === draft.slot) ? draft.slot : null,
                      })
                    }
                    style={[d.chip, d.day, on && d.chipOn]}
                  >
                    <Text style={d.dayTop}>{c.top}</Text>
                    <Text style={d.dayBottom}>{c.bottom}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {day && (
            <>
              <Text style={d.label}>Time</Text>
              <View accessibilityLabel="Time" style={d.slots}>
                {day.slots.map((s) => {
                  const on = draft.slot === s.code;
                  return (
                    <Pressable
                      key={s.code}
                      accessibilityRole="radio"
                      accessibilityLabel={s.label}
                      accessibilityState={{ checked: on, disabled }}
                      disabled={disabled}
                      onPress={() => set({ slot: s.code })}
                      style={[d.chip, d.slot, on && d.chipOn]}
                    >
                      <Text style={d.slotText}>{s.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          <Text style={d.label}>Who will collect? (optional)</Text>
          <TextInput
            value={draft.collector.name}
            onChangeText={(name) => set({ collector: { ...draft.collector, name } })}
            maxLength={60}
            editable={!disabled}
            placeholderTextColor={t.ink600}
            accessibilityLabel="Name of who collects"
            placeholder="Name"
            style={d.input}
          />
          <TextInput
            value={draft.collector.phone}
            onChangeText={(phone) => set({ collector: { ...draft.collector, phone } })}
            maxLength={16}
            keyboardType="phone-pad"
            editable={!disabled}
            placeholderTextColor={t.ink600}
            accessibilityLabel="Mobile number of who collects"
            placeholder="Mobile number"
            style={d.input}
          />
          <TextInput
            value={draft.collector.vehicle}
            onChangeText={(vehicle) => set({ collector: { ...draft.collector, vehicle } })}
            maxLength={15}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!disabled}
            placeholderTextColor={t.ink600}
            accessibilityLabel="Vehicle number"
            placeholder="Vehicle number"
            style={d.input}
          />
          <Text style={o.sub}>So the branch knows who to hand it to.</Text>
        </>
      )}
    </View>
  );
}

/** The order's pickup: the line and who collects. */
export function PickupBlockText({ p }: { p: PickupView }) {
  const who = collectorText(p.collector);
  return (
    <>
      <Text style={d.optTitle}>{pickupLine(p)}</Text>
      {who !== '' && <Text style={o.sub}>Who collects: {who}</Text>}
    </>
  );
}

const d = StyleSheet.create({
  wrap: { gap: 8 },
  how: { gap: 8 },
  list: { gap: 8 },
  opt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: TARGET,
    padding: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.surface,
  },
  optOn: { borderColor: t.amber500, backgroundColor: t.amber100 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: t.ink500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: t.ink900 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: t.ink900 },
  optTitle: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  label: {
    marginTop: 8,
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    color: t.ink900,
  },
  days: { gap: 8, paddingVertical: 2 },
  chip: {
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { borderColor: t.amber500, backgroundColor: t.amber100 },
  day: { minWidth: 74, minHeight: 56, paddingHorizontal: 10, paddingVertical: 8 },
  dayTop: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700 },
  dayBottom: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { minHeight: TARGET, minWidth: 104, paddingHorizontal: 12 },
  slotText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  input: {
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.tile,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    backgroundColor: t.surface,
  },
});
