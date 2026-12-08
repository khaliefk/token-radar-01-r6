// Farm plans for radar-7.
//
// Every ranked protocol gets eight concrete steps: what to do, what it costs,
// and how long it takes. The plan is built from the protocol's own snapshot
// facts (its chains, its category, its TVL tier) and a small deterministic
// hash of its slug, so the same snapshot always writes the same plan. The
// dashboard re-derives the same text in the browser and checks it against
// board.json word for word.

export interface FarmSubject {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  tier: 'watchlist' | 'adjacent' | 'early';
}

/** FNV-1a over the slug: a stable per-protocol seed for plan variation. */
function slugSeed(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}

/** Chains ordered by how cheap a small position is to run there. */
const CHEAP_FIRST = [
  'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Avalanche', 'Binance', 'Solana',
  'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Blast', 'Sei', 'Sonic', 'Berachain',
  'Ethereum',
];

function farmChain(chains: string[]): string {
  for (const c of CHEAP_FIRST) if (chains.includes(c)) return c;
  return chains[0] ?? 'its main chain';
}

function gasDollars(chain: string): number {
  if (chain === 'Ethereum') return 9;
  if (chain === 'Solana' || chain === 'Base' || chain === 'Polygon') return 0.4;
  return 1.2;
}

/** The core action a farmer takes, by category family. */
function coreAction(category: string | null): { verb: string; object: string; second: string } {
  switch (category) {
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Management':
      return { verb: 'supply', object: 'a stablecoin or ETH as collateral, then borrow a small amount against it and repay within the same week', second: 'open a second supply position in a different asset so the account shows two-sided activity' };
    case 'Dexs':
      return { verb: 'swap', object: 'a small amount across two or three of its main pairs, then add liquidity to the deepest pool', second: 'remove and re-add the liquidity once, so the account shows both sides of the pool' };
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
      return { verb: 'deposit', object: 'into its main vault and let the yield position sit untouched for at least two weeks', second: 'move part of the position into a second vault with a different strategy' };
    case 'Derivatives':
    case 'Options':
    case 'Synthetics':
      return { verb: 'open', object: 'a small leveraged position, keep it open for several days, then close it in full', second: 'trade a second market once so the account is not tied to a single pair' };
    case 'CDP':
    case 'CDP Manager':
    case 'Dual-Token Stablecoin':
    case 'Algo-Stables':
      return { verb: 'lock', object: 'collateral, mint a small amount of its stablecoin, hold it for a week, then repay and unlock', second: 'mint once more at a smaller size so the vault history shows repeat use' };
    case 'RWA':
      return { verb: 'buy', object: 'a small amount of its tokenized real-world asset and hold it rather than flipping it', second: 'redeem a fraction and buy again, so both entry and exit are on record' };
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return { verb: 'deposit', object: 'into one of its curated vaults and leave the allocation running', second: 'split a smaller amount into a second curator vault to show breadth' };
    case 'Basis Trading':
      return { verb: 'open', object: 'a delta-neutral basis position (spot long, perp short) at small size and hold it for a week', second: 'close and reopen the basis trade once at a different funding rate' };
    case 'Liquidity Manager':
      return { verb: 'provide', object: 'liquidity in a managed range on its main pair and let the manager rebalance it', second: 'widen the range once after a price move instead of withdrawing' };
    case 'Indexes':
      return { verb: 'buy', object: 'its index token and hold it through at least one rebalance', second: 'add a second, smaller purchase a week later' };
    case 'Launchpad':
      return { verb: 'join', object: 'a small launch allocation or stake into its launch pool when one is open', second: 'take part in a second launch so the wallet shows repeat participation' };
    case 'Payments':
    case 'Crypto Card Issuer':
      return { verb: 'make', object: 'a few small real payments through it instead of one test transaction', second: 'receive a payment back into the same wallet to show two-way flow' };
    case 'Privacy':
      return { verb: 'route', object: 'a small deposit through its privacy pool and withdraw to a fresh address after a delay', second: 'repeat with a different denomination so the pattern is not a single round trip' };
    case 'Staking Pool':
    case 'Restaking':
      return { verb: 'stake', object: 'a small amount into its pool and keep it staked for at least three weeks', second: 'stake a second tranche later rather than one lump sum' };
    case 'Prediction Market':
      return { verb: 'take', object: 'small positions in two different markets and hold them to resolution', second: 'provide a little liquidity to a market with thin depth' };
    case 'Leveraged Farming':
      return { verb: 'open', object: 'a small leveraged farm position, watch the liquidation level, and close it after a week', second: 'reopen at lower leverage so the account shows risk-managed use' };
    case 'Token Locker':
      return { verb: 'lock', object: 'a small amount for the shortest lock period it offers', second: 'extend the lock once instead of withdrawing at the first unlock' };
    default:
      return { verb: 'use', object: 'its core product with a small real position and leave that position in place', second: 'repeat the core action once more a week later at a different size' };
  }
}

function dollars(x: number): string {
  return x < 10 ? `$${x.toFixed(2)}` : `$${Math.round(x)}`;
}

/**
 * Eight steps for one protocol. `capital` is the working amount the plan
 * assumes, scaled by tier so a watchlist giant and a $6M early protocol do
 * not get the same wallet advice.
 */
export function farmSteps(p: FarmSubject): string[] {
  const seed = slugSeed(p.slug);
  const chain = farmChain(p.chains);
  const gas = gasDollars(chain);
  const act = coreAction(p.category);
  const base = p.tier === 'watchlist' ? 110 : p.tier === 'adjacent' ? 85 : 45;
  const capital = Math.round((base + seed * 40) / 5) * 5;
  const secondCapital = Math.max(10, Math.round(capital * 0.4));
  const weeks = 4 + Math.floor(seed * 5);
  const name = p.name;
  const bucket = Math.floor(seed * 3);
  const verifyFocus = [
    'whether it runs a points program, a testnet, or a public leaderboard',
    'which of its contracts are audited and whether a points or quests page exists',
    'its fee switch and governance pages, since both often gate a future distribution',
  ][bucket]!;
  const offchain = [
    `join its Discord or forum with the same wallet linked, vote in one governance poll, and finish any quest that does not ask for a payment`,
    `link the wallet on its quests page if it has one, follow its governance forum, and cast one vote so the wallet is known off-chain too`,
    `register the wallet on its community page, answer one forum thread with a real question about the ${p.category ?? 'protocol'} product, and skip any quest that asks for a payment`,
  ][bucket]!;
  const claimNote = p.tier === 'watchlist'
    ? 'watchlist protocols at this size usually snapshot early users first, so keep the position through the announcement instead of withdrawing into it'
    : p.tier === 'adjacent'
      ? 'protocols just above the floor often reward the wallets that were present before the announcement, so do not close the position in the announcement week'
      : 'early protocols usually snapshot a short list of real users, so a position held for weeks counts more than a same-day deposit';
  const steps: string[] = [
    `Verify ${name} from its official site and docs only: confirm the app domain, the contract addresses, and ${verifyFocus}. Cost: $0. Time: 20 minutes.`,
    `Set up a fresh wallet for this protocol and fund it on ${chain} with ${dollars(capital)} plus about ${dollars(gas * 3)} of gas money, keeping the rest of your funds in a separate wallet. Cost: ${dollars(gas * 3)} in gas. Time: 10 minutes.`,
    `On ${chain}, ${act.verb} ${act.object}, starting with ${dollars(capital)}. Screenshot the position and note the date, since snapshots for a future distribution are usually taken without warning. Cost: ${dollars(gas)} in gas. Time: 15 minutes.`,
    `Add breadth: ${act.second}, using about ${dollars(secondCapital)}. A wallet that only ever did one thing reads as a farmer; a wallet with two or three real actions reads as a user. Cost: ${dollars(gas)} in gas. Time: 15 minutes.`,
    `Keep the position alive for ${weeks} weeks: check in once a week, claim any rewards into the same wallet, and top up only if the position falls below ${dollars(Math.round(capital * 0.7))}. Cost: ${dollars(gas)} per weekly check, ${dollars(gas * weeks)} over ${weeks} weeks. Time: 5 minutes a week.`,
    `Do the off-chain half if ${name} offers one: ${offchain}. Cost: $0. Time: 30 minutes.`,
    `If a token is announced, do not rush the first claim hour: read the eligibility rules and claim only from the official claim page; ${claimNote}. Cost: ${dollars(gas)} in gas. Time: 20 minutes.`,
    `Wind down cleanly after claiming or after ${weeks + 2} weeks with no news: withdraw the ${p.category ?? 'core'} position, swap leftovers back to a stablecoin, and revoke the token approvals this wallet gave ${name} so nothing can move funds later. Cost: ${dollars(gas * 2)} in gas. Time: 15 minutes.`,
  ];
  return steps.map((s) => s.trim());
}

/** The plan's all-in outlay: working capital from step 2 plus every stated cost. */
export function farmOutlay(steps: string[]): number {
  let total = 0;
  const cap = steps[1]?.match(/with \$([0-9.]+) plus/);
  if (cap) total += Number(cap[1]);
  for (const s of steps) {
    const weekly = s.match(/\$([0-9.]+) over (\d+) weeks/);
    if (weekly) {
      total += Number(weekly[1]);
      continue;
    }
    const m = s.match(/Cost: \$([0-9.]+)/);
    if (m) total += Number(m[1]);
  }
  return Math.round(total * 100) / 100;
}
