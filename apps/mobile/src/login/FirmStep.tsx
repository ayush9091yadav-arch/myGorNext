import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { FirmChoice } from '@mygronext/shared';
import { fontFamily, ink } from '../theme';
import { Button, Lede, Msg, Title } from './ui';

interface Props {
  firms: FirmChoice[];
  error: string;
  onPick(firmId: string): Promise<void>;
}

/** A partner in two or more firms picks the one to open. */
export function FirmStep({ firms, error, onPick }: Props) {
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);

  const go = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    try {
      await onPick(chosen);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <Title>Choose a firm</Title>
      <Lede>Pick the firm to open in the partner portal.</Lede>
      <View accessibilityRole="radiogroup" style={s.list}>
        {firms.map((f) => {
          const on = f.id === chosen;
          return (
            <Pressable
              key={f.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={f.name}
              onPress={() => setChosen(f.id)}
              style={[s.row, on && s.rowOn]}
            >
              <View style={[s.radio, on && s.radioOn]}>{on && <View style={s.radioDot} />}</View>
              <Text style={s.name}>{f.name}</Text>
            </Pressable>
          );
        })}
      </View>
      <Msg text={error} bad />
      <Button label="Continue" busy={busy} disabled={!chosen} onPress={() => void go()} />
    </View>
  );
}

const s = StyleSheet.create({
  list: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: ink.line,
    borderRadius: 8,
    backgroundColor: ink.white,
  },
  rowOn: { borderColor: ink.ink, backgroundColor: ink.yellowSoft },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: ink.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: ink.ink },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: ink.ink },
  name: { fontFamily: fontFamily.medium, fontSize: 16, color: ink.ink, flex: 1 },
});
