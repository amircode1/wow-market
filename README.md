# WoW Market Tracker

A professional real-time auction house price tracking application for World of Warcraft. Built with Next.js 14, TypeScript, and Tailwind CSS.

## Features

### 🏠 Market Overview Dashboard
- Real-time market statistics (items, auctions, market value, volume)
- Top gainers and losers
- Trending items
- Market category breakdown and activity heatmap
- Most-traded items by volume

### 🔍 Market Browser
- Browse everything currently listed on the auction house
- Powerful search with autocomplete
- Advanced filters: quality, category, item class, price range, item level, stackable, bound, market activity, profitability, below-vendor-price
- Full sort options (name, price, item level, quantity, listings, spread)
- Filter chips and saved filter presets
- Shareable URL state for any filtered view

### 📊 Interactive Charts
- Candlestick, line, area and bar series
- Multiple timeframes (1h to 1y)
- Volume histogram
- Technical indicators: SMA, EMA, Bollinger Bands, VWAP
- Logarithmic and percentage price scales
- Fullscreen mode, PNG export and shareable chart links

### 🧾 Item Detail
- Full item metadata (quality, class, level, binding, stats, use effects)
- Current market price with min/average/median/max
- Market depth histogram across price bands
- Sellers table with sorting and pagination
- Recorded price history table with CSV export
- Related items from the same category
- Working price-alert dialog and share button

### ⭐ Watchlist Management
- Save favorite items
- Track price changes
- Bulk select, remove, export and alert
- CSV and JSON export, CSV/JSON import
- Shareable watchlist links
- Table and grid views
- Filters by quality, category and price range

### 🚨 Price Alerts
- Set price targets (above / below / % change)
- Notification frequency (once / daily / always)
- Browser notifications
- Alert management page with status filtering

### 🧮 Profit Calculator
- Crafting profit calculator
- Flipping calculator
- ROI analysis
- Break-even calculations
- Configurable auction house cut

### ⚖️ Item Comparison
- Side-by-side comparison
- Up to 6 items
- Synchronised multi-series chart with % normalisation
- Detailed metrics with best-value highlighting

### 📈 Market Analytics
- Market overview totals
- Price distribution histogram
- Volatility ranking
- Supply & demand analysis
- Flip candidate ranking
- CSV report export

### 🌍 Realm Selection
- All WoW realms supported
- Connected realm grouping
- Realm status indicators
- Quick realm switching

### ✨ WoW Forever Edition
- A second, fully separate edition next to Retail: Blizzard's permanent
  vanilla-rooted game (launched 2026-11-04, client 1.60.1.x)
- Uses the Forever namespaces (`dynamic-forever-{region}`,
  `static-forever-{region}`) and the ruleset-based auction endpoints
- No realms: 15 auction houses (Alliance / Horde / Blackwater × PvP /
  Normal / Hardcore / RP / RP PvP), picked from the header
- Dedicated `/forever` overview page; every other page (items, dashboard,
  charts, history) follows the edition switcher
- Item names fall back to Wowhead's Forever tooltip data for the ~43% of
  Forever item ids the Forever catalogue does not carry

## Technology Stack

- **Framework**: Next.js 14 with App Router
- **Language**: TypeScript 5.0+
- **Styling**: Tailwind CSS 4.0+
- **UI Components**: shadcn/ui
- **Charts**: Lightweight Charts (TradingView)
- **State Management**: Zustand + TanStack Query
- **Storage**: localStorage + IndexedDB (Dexie)
- **API**: Blizzard Battle.net API

## Getting Started

### Prerequisites

- Node.js 20+
- npm or pnpm
- Blizzard API credentials

### Installation

1. Clone the repository:
```bash
git clone <repository-url>
cd wow-market-tracker
```

2. Install dependencies:
```bash
npm install
```

3. Set up environment variables:
```bash
cp .env.example .env.local
```

Edit `.env.local` with your Blizzard API credentials:
```env
NEXT_PUBLIC_BLIZZARD_REGION=us
BLIZZARD_CLIENT_ID=your_client_id_here
BLIZZARD_CLIENT_SECRET=your_client_secret_here
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

4. Run the development server:
```bash
npm run dev
```

5. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Blizzard API Setup

1. Go to [Blizzard Developer Portal](https://develop.battle.net/)
2. Create a new application
3. Note your Client ID and Client Secret
4. Add them to your `.env.local` file

## Project Structure

```
wow-market-tracker/
├── app/                    # Next.js App Router pages
│   ├── api/               # API routes (Blizzard API proxy)
│   ├── items/              # Item pages
│   ├── realms/             # Realm selection
│   ├── watchlist/          # Watchlist management
│   ├── calculator/         # Profit calculator
│   ├── compare/            # Item comparison
│   └── settings/           # User settings
├── components/             # React components
│   ├── ui/                 # shadcn/ui components
│   ├── charts/             # Chart components
│   ├── items/              # Item-related components
│   ├── market/             # Market components
│   └── layout/             # Layout components
├── lib/                    # Utility libraries
│   ├── blizzard-api.ts     # Blizzard API client
│   ├── database.ts         # IndexedDB setup
│   ├── storage.ts          # localStorage utilities
│   └── utils.ts            # General utilities
├── hooks/                  # Custom React hooks
├── store/                  # Zustand stores
├── types/                  # TypeScript type definitions
└── config/                 # Configuration files
```

## Features in Detail

### Real-time Price Tracking
- Fetches auction house data every 5 minutes
- Calculates price statistics (min, max, avg, median)
- Tracks price changes over time
- Collects a price snapshot for every listed item every 15 minutes, server-side, so the history is shared by all visitors and survives a browser cache clear

### Professional Charts
- Candlestick charts with OHLCV data
- Multiple timeframes and chart types
- Volume indicators
- Technical analysis tools
- Responsive design
- History that keeps growing: the server-side collector records every item in the market, not just the ones you have open

### Smart Caching
- IndexedDB for large datasets
- localStorage for user preferences
- Aggressive API response caching
- Stale-while-revalidate strategy

### Mobile Responsive
- Mobile-first design
- Touch-optimized charts
- Responsive navigation

## API Endpoints

The application uses Next.js API routes as a proxy to the Blizzard API:

- `GET /api/blizzard/realms` - Get connected realms
- `GET /api/blizzard/realms/[id]` - Get realm details
- `GET /api/blizzard/auctions/[realmId]` - Get per-item auction summaries for a realm
- `GET /api/blizzard/commodities` - Get per-item summaries for the region-wide trade goods house
- `GET /api/blizzard/listings/[realmId]/[itemId]` - Get the raw listings for one item
- `GET /api/blizzard/items/search` - Search items
- `GET /api/blizzard/items/[id]` - Get item details
- `GET /api/blizzard/items/[id]/media` - Get item media
- `GET /api/blizzard/items/media` - Get icons for a batch of items (`?ids=1,2,3`)
- `GET /api/blizzard/token` - Get the WoW Token price
- `GET /api/blizzard/history/[itemId]` - Get the price history for one item
  (`?realmId=&region=&source=realm|commodities&timeframe=&limit=`)
- `GET /api/blizzard/history` - Health and coverage report for the history store
- `GET /api/blizzard/forever/rulesets` - Forever rulesets + auction-house catalogue (`?region=`)
- `GET /api/blizzard/forever/auctions/[houseId]` - One Forever house, pre-aggregated (`?region=`)
- `GET /api/health` - Lightweight health / keep-alive ping

Every market endpoint accepts `?edition=retail|forever` (default `retail`).

### Item metadata

Blizzard's auction listings no longer embed the item object — a listing only
carries `{ id, context, bonus_lists, modifiers }`. The name, quality, class and
icon of each listed item therefore have to be resolved separately.

`lib/item-meta-cache.ts` runs a background crawl that does exactly that, and
persists the result to `data/item-meta/items.json` so a restart does not have
to re-resolve the whole catalogue. The crawl tries the live
(`static-{region}`) and Classic Era (`static-classic-{region}`) namespaces,
because an id can exist in either one and the listing does not say which.

Two things keep names present on the deployed (serverless) site, where the
background crawl is killed when the function returns:

1. **A committed seed** — `data/item-meta-seed.json` (~30k items) is loaded on
   cold start, so the first response already carries names. Regenerate it
   with `npm run seed:item-meta` after the local cache warms up.
2. **Inline hydration** — the market routes resolve the first page of items
   synchronously before responding, so the visible rows are never nameless.

Market payloads are also served stale-while-revalidate from an in-process
cache (`lib/market-cache.ts`): the first request pays the upstream cost,
every following one is instant until the background refresh lands.

### Price history

Blizzard's API exposes **no** historical endpoint — there is no way to ask it
what a price was last week. The history has to be collected.

`lib/history-collector.ts` polls the auction house and the commodities house
every 15 minutes and records a price snapshot for **every listed item**, not
just the ones somebody has open in a tab. The snapshots are written to a
SQLite database at `data/price-history/history.db` (created with
`node:sqlite`, which needs Node 22.5+ — Netlify is pinned to Node 22; on an
older runtime the store simply reports itself unavailable and the app falls
back to the browser-local history). Snapshots older than a year are pruned
and the freed pages reclaimed with `VACUUM`.

The history is stored per **scope**, because prices are only comparable within
a market:

| Scope | What it holds |
| --- | --- |
| `us:realm:11` | One realm's auction house |
| `us:commodities` | The region-wide trade goods house |
| `us:forever:110` | One WoW Forever auction house |

The two are never mixed, so a chart can never draw a line between a realm
price and a commodity price, and switching region in the UI does not splice
two unrelated series into one.

The browser still keeps its own copy in IndexedDB — it is fresher, because it
updates on every page view — and the client merges the two series on
`timestamp` when it renders the chart.

To see how much history has accumulated:

```bash
curl http://localhost:3000/api/blizzard/history
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## License

This project is licensed under the MIT License.

## Disclaimer

This application is not affiliated with Blizzard Entertainment. World of Warcraft is a trademark of Blizzard Entertainment. Data is provided by the Blizzard Battle.net API.

## Support

For support, please open an issue on GitHub or contact the development team.

---

Made with ❤️ for the WoW community