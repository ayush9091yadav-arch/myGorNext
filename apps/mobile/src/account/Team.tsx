import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  TeamResponse,
  formatPhone,
  teamCardLabel,
  type Team,
  type TeamCard,
  type TeamCategory,
} from '@mygronext/shared';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import { HelpCard, SectionHeader, Sheet, s as ui } from './ui';
import { useAccountQuery } from './useAccountQuery';

/**
 * Your GroNext team (plan 9, rulings 139-140), as on the web: per category the name the API
 * resolved (territory owner, salesperson, desk) and the category's desk line, tap to call. Never
 * a personal number and never WhatsApp. Until the team read answers (or if it fails) the general
 * help card stands in. Memory only; the tree remounts on firm switch, so nothing carries over.
 */
export const useTeam = () => useAccountQuery('/team', TeamResponse);

const call = (c: TeamCard) => () => void Linking.openURL(`tel:${c.line.phone}`);
const lineText = (c: TeamCard) => `${c.line.label} ${formatPhone(c.line.phone)}`;

function TeamRow({ card }: { card: TeamCard }) {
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
        <Text style={k.line}>{lineText(card)}</Text>
      </View>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Call ${card.name}, ${card.line.label}`}
        onPress={call(card)}
        style={k.call}
      >
        <Icon name="phone" size={18} />
        <Text style={k.callText}>Call</Text>
      </Pressable>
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
  /** false where the page lists Report a problem itself (You, Ruling 502). */
  showReport?: boolean;
}) {
  return (
    <Sheet label="Your GroNext team">
      <SectionHeader accent title="Your GroNext team" />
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
        <Pressable accessibilityRole="link" onPress={onReport} style={k.report}>
          <Text style={k.reportText}>Report a problem</Text>
          <Icon name="chevron" size={16} color={t.link} />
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

/** Product and offer screens: that category's card. Pure, for tests. */
export function CategoryTeamView({ card, lead }: { card?: TeamCard; lead: string }) {
  if (!card) return <HelpCard lead={lead} text="Call your GroNext team" />;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${lead} Call ${card.name}, ${card.line.label}`}
      onPress={call(card)}
      style={ui.help}
    >
      <View style={ui.helpIc}>
        <Icon name="phone" size={22} />
      </View>
      <View style={k.who}>
        <Text style={ui.helpText}>
          <Text style={ui.bold}>{lead}</Text> Call {card.name}
        </Text>
        <Text style={k.line}>{lineText(card)}</Text>
      </View>
      <Icon name="chevron" size={20} color={t.ink700} />
    </Pressable>
  );
}

/** Other (not IT, CE or SDA) keeps the general help card. */
export function CategoryTeam({
  category,
  lead,
}: {
  category: TeamCategory | 'OTHER';
  lead: string;
}) {
  const q = useTeam();
  const card = q.state === 'ok' && category !== 'OTHER' ? q.data?.byCategory[category] : undefined;
  return <CategoryTeamView card={card} lead={lead} />;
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
  list: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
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
  name: { fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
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
  reportText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.link },
});
