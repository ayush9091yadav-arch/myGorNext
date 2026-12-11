import { Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import {
  TeamResponse,
  teamCardLabel,
  type Team,
  type TeamCard,
  type TeamCategory,
} from '@mygronext/shared';
import { useCallUrl } from '../contact';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import { HelpCard, SectionHeader, Sheet } from './ui';
import { useAccountQuery } from './useAccountQuery';
import { pressedFx } from '../ui/ds';

/**
 * GroNext team (plan 9, rulings 139-140), as on the web: per category the name the API
 * resolved (territory owner, salesperson, desk) and the category's desk line, tap to call. Never
 * a personal number and never WhatsApp. Until the team read answers (or if it fails) the general
 * help card stands in. Memory only; the tree remounts on firm switch, so nothing carries over.
 */
export const useTeam = () => useAccountQuery('/team', TeamResponse);

function TeamRow({ card }: { card: TeamCard }) {
  const callUrl = useCallUrl();
  return (
    <View style={k.row}>
      {/* Ruling 428, amended by 452: the category's glyph, plain */}
      <View style={k.ic}>
        <Icon
          name={
            card.categories[0] === 'IT'
              ? 'laptop'
              : card.categories[0] === 'CE'
                ? 'tv'
                : 'appliance'
          }
          size={20}
          color={t.ink700}
        />
      </View>
      <View style={k.who}>
        <Text style={k.cat}>{teamCardLabel(card)}</Text>
        <Text style={k.name}>{card.name}</Text>
      </View>
      {callUrl && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Call GroNext about ${teamCardLabel(card)}`}
          onPress={() => void Linking.openURL(callUrl)}
          style={({ pressed }) => [k.call, pressed && pressedFx]}
        >
          <Icon name="phone" size={18} />
          <Text style={k.callText}>Call GroNext</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Home's sheet: the rows (or the help card), and Report a problem. Pure, for tests. */
export function TeamSheetView({
  team,
  onReport,
  showReport = true,
}: {
  team?: Team;
  onReport: () => void;
  /** false where the page lists Report a problem itself (You, Ruling 511). */
  showReport?: boolean;
}) {
  return (
    <Sheet label="GroNext team">
      <SectionHeader accent title="GroNext team" />
      {team ? (
        <>
          {team.territory && <Text style={k.territory}>Territory: {team.territory}</Text>}
          <View style={k.list}>
            {team.home.map((c) => (
              <TeamRow key={c.categories.join('-')} card={c} />
            ))}
          </View>
        </>
      ) : (
        <>
          <Text style={k.text}>
            Questions about a bill or a payment? Call us and we will sort it out.
          </Text>
          <HelpCard />
        </>
      )}
      {showReport && (
        <Pressable
          accessibilityRole="link"
          onPress={onReport}
          style={({ pressed }) => [k.report, pressed && pressedFx]}
        >
          <Text style={k.reportText}>Report a problem</Text>
          <Icon name="chevron" size={16} color={t.ink900} />
        </Pressable>
      )}
    </Sheet>
  );
}

export function TeamSheet({
  onReport,
  showReport = true,
}: {
  onReport: () => void;
  showReport?: boolean;
}) {
  const q = useTeam();
  return (
    <TeamSheetView
      team={q.state === 'ok' ? q.data : undefined}
      onReport={onReport}
      showReport={showReport}
    />
  );
}

/** Product and offer screens: "Need details? Call GroNext", the one number (owner 03-12-2026). */
export function CategoryTeam({ lead }: { category?: TeamCategory | 'OTHER'; lead: string }) {
  return <HelpCard lead={lead} text="Call GroNext" />;
}

const k = StyleSheet.create({
  territory: {
    marginTop: -4,
    marginBottom: 10,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: t.ink700,
  },
  text: {
    marginBottom: 12,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: t.ink700,
  },
  // redesign 09-12: rows parted by hairlines inside the card (was a bordered box per person)
  list: { gap: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.line300,
  },
  who: { flex: 1, gap: 2 },
  // Ruling 452: the category's glyph as a plain line icon, no tinted circle
  ic: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cat: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: t.ink600,
  },
  name: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  line: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
  call: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET,
    paddingHorizontal: 16,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
  },
  callText: { fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },
  report: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    marginTop: 10,
  },
  reportText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
});
