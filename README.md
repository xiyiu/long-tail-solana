# Long Tail — Solana Narrative Rotation & Launchpad Survival

> Built for the Superteam × CoinGecko Long Tail hackathon (Analytics, Data & Media track),
> from 2026-12-13. Live demo and demo video links are at the bottom of this README.

Most dashboards show prices. This one answers two questions Solana traders and writers actually ask:

1. **Where is capital rotating?** A narrative rotation board ranking CoinGecko categories (AI, DePIN, RWA,
   meme, gaming, DeFi…) by *relative strength* — category market-cap change minus total market change —
   so rotation is visible even on red days, with an auto-written daily note.
2. **Which launches survive?** A launchpad survival study of pump.fun pools on Solana at day 1, day 7 and
   day 30 — alive means at least $1,000 in reserves and a trade in the last 24 hours. In the
   2026-12-15 snapshot (1,199 / 1,185 pools sampled at day 1 / day 7; day 30 is a near-census, 272 of the
   ~280 pools still indexed), 10.9% were alive at day 1, 10.5% at day 7 and 9.9% at day 30 — only about
   1 in 10, and percentages of what CoinGecko still indexes. The real story is the denominator: ~43,500
   pools from the day-1 window are still indexed, versus ~5,140 at day 7 and ~280 at day 30. That
   survivorship bias is stated on the page, not hidden, and survival here is an upper bound.

A data-quality guard runs before anything is ranked: if a category aggregate moves far more than the
market-cap-weighted move of its top-3 constituents (RWA printed −42.8% on 2026-12-14 while its top
coins moved ~+0.2%, and +70.1% vs −1.2% on 2026-12-15), the category is flagged on the page and
excluded from the ranking instead of being reported as rotation.

**Auditable by design:** every figure traces to the CoinGecko API endpoints listed below; the survival
definition (reserve ≥ $1,000 and ≥1 trade in the last 24h), the stratified sample size per cohort, the
still-indexed denominator and the survivorship-bias upper bound are printed next to the numbers, and
`node scripts/fetch-data.mjs` reproduces the snapshot into `public/data.json` (daily copies in
`data/history/`) so any judge can re-run and check.

## Setup

```bash
cp .env.example .env        # optional: add your CoinGecko Analyst key
node scripts/fetch-data.mjs # writes public/data.json + data/history/<date>.json
npx serve public            # or any static server
```

No build step, no dependencies. Without a key the fetcher uses CoinGecko's public API (keyless,
rate-limited); with `COINGECKO_API_KEY` set it uses the pro host and unlocks the onchain endpoints.
The key is read from the environment or a local `.env` and is never written to any output file.

## How CoinGecko API is used

- `GET /coins/categories` — category market caps and 24h changes (the rotation board).
- `GET /global` — total market cap change and dominance (the relative-strength baseline).
- `GET /global/market_cap_chart` (Analyst) — week-on-week and 30-day total market change.
- `GET /coins/markets?category=solana-ecosystem` — Solana ecosystem leaders with 24h/7d changes;
  the solana-ecosystem category aggregate is synthesized from its top-250 coins because the category
  endpoint returns null aggregates for it.
- `GET /coins/{id}/market_chart` (Analyst) — each narrative's bellwether coin, for the 7d/30d
  week-on-week check (category history is not an endpoint).
- `GET /onchain/pools/megafilter` (Analyst) — Solana pump.fun pools sorted by creation time for the
  launchpad survival cohorts: a stratified sample of 60 pages across each 24h creation window
  (~1,180 pools per cohort; a 20-page sample swung several points between runs, so it was enlarged).
- Daily snapshots are kept in `data/history/` so week-on-week share shifts can be computed.
- Data is attributed to CoinGecko in the page footer, per the attribution guide.

## How Solana is used

- The board is Solana-centric: Solana ecosystem assets and narrative share from CoinGecko markets,
  and Solana onchain pools (network `solana`, DEX `pump-fun`) for the launchpad survival study.
- Submission is made from a Solana wallet (Phantom) on Superteam Earn.

## Built during the hackathon

Built from 2026-12-13 for Long Tail. The fetch/snapshot pattern reuses the data-layer approach from
our earlier Solana Perps paper-trading terminal (separate project, Dec 1–8); all Long Tail code in
this repo — category rotation, relative strength, the reconstitution guard, survival cohorts,
dashboard — is new.

## Screenshots

![Rotation board](docs/screenshots/01-rotation.png)

![Solana ecosystem board](docs/screenshots/02-solana.png)

![Launchpad survival](docs/screenshots/03-survival.png)

## Links

- Live demo: https://xiyiu.github.io/long-tail-solana/public/
- Demo video: provided as a YouTube link in the Superteam submission (recorded 2026-12-15 against the live snapshot above)
