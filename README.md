# Brick Bank 🧱

A LEGO set inventory app running on a Raspberry Pi. Track your collection, scan barcodes, monitor retirement dates, and manage a wishlist of sets to buy before they're gone.

Sister project to [What's in the Fridge](https://github.com/martinezr1/whats-in-the-fridge).

| | | |
|:---:|:---:|:---:|
| <img src="screenshots/collection.png" width="300"> | <img src="screenshots/wishlist.png" width="300"> | <img src="screenshots/add.png" width="300"> |

## Features

- **Barcode scanning** — scan EAN-13 barcodes with your phone camera to instantly look up and add sets
- **Set lookup** — search by set number or name via the Rebrickable API
- **Retirement tracking** — displays whether a set is retired or has an upcoming exit date (sourced from Brickset)
- **Urgency indicators** — color-coded badges show how soon wishlist sets will retire (red ≤90 days, yellow ≤1 year)
- **Wishlist** — separate tab for sets you want to buy, with one-click move-to-collection
- **Duplicate detection** — scanning a set you already own prompts to increment quantity instead of creating a duplicate entry
- **Multiple conditions** — track sets as Sealed, Complete, Built, Display, Incomplete, Parts Only
- **Views & sorting** — grid, compact, and rows layouts with search and sort for both collection and wishlist
- **Auto-refresh** — wishlist retirement data refreshes weekly in the background

## Stack

- **Backend** — Python 3.11, FastAPI, SQLAlchemy, SQLite
- **Frontend** — Vanilla JS + HTML/CSS, no build step
- **APIs** — [Rebrickable](https://rebrickable.com/api/) (set data + images), [Brickset](https://brickset.com/tools/webservices/v3) (barcode lookup + retirement info)
- **Infrastructure** — Docker, Caddy reverse proxy, Raspberry Pi

## Requirements

- Docker and Docker Compose
- Rebrickable API key
- Brickset API key

## Setup

### 1. Clone the repo

```bash
git clone https://github.com/martinezr1/brick-bank.git
cd brick-bank
```

### 2. Create your `.env` file

```bash
cp .env.example .env
```

Edit `.env` and add your API keys:

```env
REBRICKABLE_API_KEY=your_rebrickable_key_here
BRICKSET_API_KEY=your_brickset_key_here
```

**Get API keys:**
- Rebrickable: [rebrickable.com/api/](https://rebrickable.com/api/)
- Brickset: [brickset.com/tools/webservices/v3](https://brickset.com/tools/webservices/v3)

### 3. Build and start

```bash
docker compose up -d --build
```

The app will be available at `http://localhost:8083`.

## Development

Frontend changes take effect immediately (volume-mounted — no restart needed).

Backend changes require a container rebuild:

```bash
docker compose up -d --build
```

Or a quick restart if you only changed Python files:

```bash
docker restart brick-bank
```

## Data

The SQLite database is stored in the `brickbank-data` Docker volume at `/data/brinkbank.db`. Set images are also stored in this volume under `/data/uploads/`.

To back up your data:

```bash
docker run --rm -v brickbank-data:/data -v $(pwd):/backup alpine \
  tar czf /backup/brickbank-backup.tar.gz /data
```

## License

MIT
