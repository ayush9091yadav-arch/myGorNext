import {
  TeamResponse,
  formatPhone,
  teamCardLabel,
  type TeamCard,
  type TeamCategory,
} from '@mygronext/shared';
import { Icon } from './icons';
import { HelpCard, SectionHeader } from './ui';
import { useAccountQuery } from './useAccountQuery';

/**
 * Your GroNext team (plan 9, rulings 139-140): who to call per category. The API resolves the
 * fallback (territory owner, salesperson, desk) and every card carries its category's desk line,
 * never a personal number and never WhatsApp. Until the team read answers (or if it fails), the
 * general help card stands in, so there is always a number to call. Held in memory only and
 * dropped on firm switch with the other account reads.
 */
export function useTeam() {
  return useAccountQuery('/team', TeamResponse);
}

const telOf = (c: TeamCard) => `tel:${c.line.phone}`;

function TeamRow({ card }: { card: TeamCard }) {
  return (
    <li className="team-row">
      <span className="team-ic" aria-hidden="true">
        <Icon
          name={
            card.categories[0] === 'IT'
              ? 'laptop'
              : card.categories[0] === 'CE'
                ? 'tv'
                : 'appliance'
          }
          size={18}
        />
      </span>
      <span className="team-cat">{teamCardLabel(card)}</span>
      <span className="team-who">
        <b>{card.name}</b>
        <span className="team-line">
          {card.line.label} {formatPhone(card.line.phone)}
        </span>
      </span>
      <a
        className="team-call"
        href={telOf(card)}
        aria-label={`Call ${card.name}, ${card.line.label}`}
      >
        <Icon name="phone" size={18} />
        <span>Call</span>
      </a>
    </li>
  );
}

/** Home: one row per category (CE and SDA merged when the same), and Report a problem. */
export function TeamModule() {
  const q = useTeam();
  const team = q.state === 'ok' ? q.data : undefined;
  return (
    <aside className="mod team-mod" aria-labelledby="h-team">
      <SectionHeader id="h-team" title="Your GroNext team" />
      {team ? (
        <>
          {team.territory && <p className="team-territory">Territory: {team.territory}</p>}
          <ul className="team-list">
            {team.home.map((c) => (
              <TeamRow key={c.categories.join('-')} card={c} />
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="team-text">
            Questions about a bill or a payment? Call us and we will sort it out.
          </p>
          <HelpCard />
        </>
      )}
      <a className="team-report" href="#report">
        <Icon name="help" size={20} />
        <span>Report a problem</span>
        <Icon name="chevron" size={16} className="team-report-go" />
      </a>
    </aside>
  );
}

/**
 * Product and offer pages: the card for that category ("Need details? Call Ravi Patel"), with
 * the desk line under it. Other (not IT, CE or SDA) and a team read that has not answered keep
 * the general help card.
 */
export function CategoryTeamCard({
  category,
  lead,
}: {
  category: TeamCategory | 'OTHER';
  lead: string;
}) {
  const q = useTeam();
  const card = q.state === 'ok' && category !== 'OTHER' ? q.data?.byCategory[category] : undefined;
  if (!card) return <HelpCard lead={lead} text="Call your GroNext team" />;
  return (
    <a className="help-card team-help" href={telOf(card)}>
      <span className="help-ic" aria-hidden="true">
        <Icon name="phone" size={22} />
      </span>
      <span className="help-text">
        <b>{lead}</b> Call {card.name}
        <span className="team-line">
          {card.line.label} {formatPhone(card.line.phone)}
        </span>
      </span>
      <Icon name="arrow" size={20} className="help-go" />
    </a>
  );
}
