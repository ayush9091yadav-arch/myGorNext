import { TeamResponse, teamCardLabel, type TeamCard, type TeamCategory } from '@mygronext/shared';
import { Icon } from './icons';
import { useCallHref } from '../contact';
import { HelpCard, SectionHeader } from './ui';
import { useAccountQuery } from './useAccountQuery';

/**
 * GroNext team (plan 9, rulings 139-140): who to call per category. The API resolves the
 * fallback (territory owner, salesperson, desk) and every card carries its category's desk line,
 * never a personal number and never WhatsApp. Until the team read answers (or if it fails), the
 * general help card stands in, so there is always a number to call. Held in memory only and
 * dropped on firm switch with the other account reads.
 */
export function useTeam() {
  return useAccountQuery('/team', TeamResponse);
}

function TeamRow({ card }: { card: TeamCard }) {
  const callHref = useCallHref();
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
      </span>
      {callHref && (
        <a
          className="team-call"
          href={callHref}
          aria-label={`Call GroNext about ${teamCardLabel(card)}`}
        >
          <Icon name="phone" size={18} />
          <span>Call GroNext</span>
        </a>
      )}
    </li>
  );
}

/** Home: one row per category (CE and SDA merged when the same), and Report a problem. */
export function TeamModule() {
  const q = useTeam();
  const team = q.state === 'ok' ? q.data : undefined;
  return (
    <aside className="mod team-mod" aria-labelledby="h-team">
      <SectionHeader id="h-team" title="GroNext team" />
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
 * Product and offer pages: "Need details? Call GroNext", the one GroNext number (owner
 * 03-12-2026; no card per category any more).
 */
export function CategoryTeamCard({ lead }: { category: TeamCategory | 'OTHER'; lead: string }) {
  return <HelpCard lead={lead} text="Call GroNext" />;
}
