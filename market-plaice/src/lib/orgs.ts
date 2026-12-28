// Lookup of the current organisations for code outside React state (links, labels, outreach).
// The app provider refreshes it whenever organisations load or change.
import { accounts as seedAccounts } from '../data/accounts';
import { manufacturers as seedMakers } from '../data/manufacturers';
import type { Account, Manufacturer } from '../data/types';

let makers: Manufacturer[] = seedMakers;
let accounts: Account[] = seedAccounts;

export function setOrgRegistry(m: Manufacturer[], a: Account[]) {
  makers = m;
  accounts = a;
}

export type Org = { kind: 'maker'; m: Manufacturer } | { kind: 'account'; a: Account };

export const findOrg = (id: string): Org | null => {
  const m = makers.find((x) => x.id === id);
  if (m) return { kind: 'maker', m };
  const a = accounts.find((x) => x.id === id);
  return a ? { kind: 'account', a } : null;
};

export const orgName = (id: string | null) => (id ? makers.find((x) => x.id === id)?.name ?? accounts.find((x) => x.id === id)?.name ?? id : '');

export const allMakers = () => makers;
export const allAccounts = () => accounts;
export const isLive = (o: { meta?: { status: string } }) => o.meta?.status !== 'Archived';
