import { COMPANY, OFFER, OFFER_LONG } from '../config';

export interface Target {
  kind: 'maker' | 'account' | 'notice' | 'programme';
  name: string;
  /** The org's angle / need / summary from reference data. */
  context: string;
  /** Most recent signal or trigger. */
  signal?: string;
  sector?: string;
  deadline?: string | null;
  ref?: string;
}

export interface Template {
  id: string;
  label: string;
  for: Target['kind'][];
  subject: (t: Target) => string;
  body: (t: Target, firstName: string, sender: string) => string;
}

const hi = (n: string) => (n ? `Hi ${n},` : 'Hello,');
// Lower-case the first letter unless it starts an acronym ("UK gigafactory" stays as is).
const lower = (s: string) => (/^[A-Z][A-Z0-9]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const sig = (s: string) => `Best regards,\n${s || '[Your name]'}\n${COMPANY}`;

export const templates: Template[] = [
  {
    id: 'maker-early',
    label: 'Cell maker: early integration partnership',
    for: ['maker'],
    subject: (t) => `${t.name} cells on ${COMPANY}: before customers ask`,
    body: (t, n, s) => `${hi(n)}

${t.signal ? `I saw ${lower(t.signal)}. ` : ''}When a new cell reaches OEM engineers, the first thing they ask for is independent data and a model they can drop into their simulations.

${COMPANY} provides ${OFFER_LONG}. For new cells we can characterise samples early, so your application engineering team has validated models to hand to customers from the first evaluation.

Would a 20-minute call to explore a pilot on your next samples be useful?

${sig(s)}`,
  },
  {
    id: 'maker-channel',
    label: 'Cell maker: platform as a sales channel',
    for: ['maker'],
    subject: (t) => `Putting ${t.name} cells in front of more engineering teams`,
    body: (t, n, s) => `${hi(n)}

Engineering teams in automotive, aerospace and defence use ${COMPANY} to shortlist cells. Cells with validated models on the platform get evaluated; cells without them often don't make the shortlist.

${t.context}

We'd like to discuss listing ${t.name} cells with independently validated models. It costs your team very little time and widens the set of programmes that can design you in.

Open to a short call next week?

${sig(s)}`,
  },
  {
    id: 'client-intro',
    label: 'Client: cell selection and modelling',
    for: ['account'],
    subject: (t) => `Cell data for ${t.name}${t.sector ? `'s ${t.sector.toLowerCase()} programmes` : ''}`,
    body: (t, n, s) => `${hi(n)}

${t.signal ? `Congratulations on ${lower(t.signal)}. ` : ''}${t.context}

${COMPANY} gives battery teams ${OFFER}: independent test results and parameterised models for commercial cells, ready for your simulation tools. Teams use it to compare suppliers on the same basis and cut months from cell selection.

Could I show you how it would work on the cells you are evaluating now?

${sig(s)}`,
  },
  {
    id: 'client-defence',
    label: 'Client: defence / drone assurance',
    for: ['account'],
    subject: (t) => `Battery assurance data for ${t.name}`,
    body: (t, n, s) => `${hi(n)}

Endurance, cold-weather performance and safety margins in uncrewed systems come down to cell choice, and supply chains are shifting fast.

${COMPANY} provides independent, test-backed models for commercial cells, so your team can qualify alternatives quickly and evidence the choice for assurance.

${t.context}

Would a short technical call be useful?

${sig(s)}`,
  },
  {
    id: 'notice',
    label: 'Tender / programme: clarification and fit',
    for: ['notice', 'programme'],
    subject: (t) => `${t.name}${t.ref ? ` (${t.ref})` : ''}: battery data and modelling`,
    body: (t, n, s) => `${hi(n)}

I'm writing about "${t.name}"${t.deadline ? `, which closes on ${new Date(t.deadline).toLocaleDateString('en-GB')}` : ''}.

${COMPANY} provides ${OFFER_LONG}. That looks relevant to the battery aspects of this requirement, either directly or as a specialist partner to a lead bidder.

Could you confirm whether battery performance data or modelling is in scope, or point me to the right contact for clarification questions?

${sig(s)}`,
  },
  {
    id: 'consortium',
    label: 'Consortium partner invitation',
    for: ['programme', 'notice', 'maker', 'account'],
    subject: (t) => `Partnering on ${t.name}`,
    body: (t, n, s) => `${hi(n)}

We're looking at "${t.name}" and think a joint bid would be stronger than either of us alone.

${COMPANY} would bring ${OFFER}: cell characterisation, parameterised models and simulation support as a defined work package.

Are you planning to bid, and would you be open to a quick call about roles?

${sig(s)}`,
  },
];

export const followUps = (t: Target, n: string, s: string) => [
  { day: 4, subject: `Re: ${t.name}`, body: `${hi(n)}\n\nFollowing up on my note below. If cell data isn't on your radar right now, is there someone in your battery or simulation team I should speak to instead?\n\n${sig(s)}` },
  { day: 10, subject: `A quick example for ${t.name}`, body: `${hi(n)}\n\nIn case it helps, I can share a short example of how a team used ${COMPANY} models to compare three suppliers' cells in days rather than months. Happy to send it over, or walk through it on a 15-minute call.\n\n${sig(s)}` },
];
