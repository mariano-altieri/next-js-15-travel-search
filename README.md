# Travel Search Engine

A comprehensive accommodation search and discovery platform that provides intelligent geospatial search, multi-provider data ingestion, and real-time availability/pricing capabilities for vacation rentals and hotels.

## Features

- **Accommodation Search**: Search hotels, resorts, apartments, hostels, and villas
- **Geospatial Intelligence**: Location-based search with geohashing and geocoding
- **Multi-Provider Data**: Integrates with OpenStreetMap and supports multiple data sources
- **Availability & Pricing**: Real-time availability snapshots and price tracking
- **Advanced Filtering**: Filter by amenities, property types, dates, guests, and pricing
- **Performance Optimized**: Redis caching, tile-based search, and distributed tracing

## Prerequisites

- [Docker](https://www.docker.com/) and Docker Compose
- [Bun](https://bun.sh/) (recommended) or Node.js 18+
- Git

## Quick Start

### 1. Clone and Setup

```bash
git clone <repository-url>
cd travel/playground
```

### 2. Start Infrastructure Services

```bash
# Start PostgreSQL and Redis
docker-compose up -d
```

### 3. Install Dependencies

```bash
cd web
bun install
# or with npm: npm install
```

### 4. Environment Setup

Create a `.env` file in the `web` directory:

```bash
# Database
DATABASE_URL="postgresql://app:app@localhost:5432/app"

# Redis (optional, defaults to localhost:6379)
REDIS_URL="redis://localhost:6379"
```

### 5. Database Setup

```bash
# Generate Prisma client
bun run prisma generate

# Run database migrations
bun run prisma db push

# Seed the database with sample data
bun run db:seed
bun run db:seed:volatile
```

### 6. Start Development Server

```bash
bun run dev
```

The application will be available at [http://localhost:3000](http://localhost:3000)

## Available Scripts

```bash
# Development
bun run dev              # Start development server with Turbopack
bun run build            # Build for production
bun run start            # Start production server
bun run lint             # Run ESLint

# Database
bun run db:seed          # Seed database with sample listings
bun run db:seed:volatile # Seed availability and pricing data
bun run prisma studio    # Open Prisma Studio (database GUI)

# Data Ingestion
bun run ingest:osm:city  # Ingest OSM data for a specific city
bun run prewarm          # Prewarm cache with common searches
```

## API Endpoints

- `GET /api/search` - Search accommodations with filters
- `GET /api/search+meta` - Search with metadata and enrichment
- `GET /api/listings` - List accommodations by city
- `GET /api/price` - Get pricing information
- `GET /api/availability` - Check availability
- `GET /api/enrich` - Enrich listing data

## Project Structure

```
playground/
├── docker-compose.yml          # Infrastructure services
├── web/                        # Next.js application
│   ├── src/
│   │   ├── app/               # Next.js app router
│   │   │   ├── api/           # API routes
│   │   │   └── search/        # Search page
│   │   ├── components/        # React components
│   │   ├── lib/              # Utilities and business logic
│   │   │   ├── cache/        # Redis caching
│   │   │   ├── geo/          # Geospatial utilities
│   │   │   ├── ingest/       # Data ingestion
│   │   │   ├── search/      # Search logic
│   │   │   └── metrics/     # Tracing and metrics
│   │   ├── prisma/          # Database schema and migrations
│   │   ├── providers/       # External data providers
│   │   └── scripts/         # Utility scripts
│   └── package.json
└── README.md
```

## Technology Stack

- **Frontend**: Next.js 15, React 19, TypeScript, Tailwind CSS
- **Backend**: Next.js API Routes, Prisma ORM
- **Database**: PostgreSQL 16
- **Cache**: Redis 7
- **Runtime**: Bun (or Node.js)
- **Data Sources**: OpenStreetMap (OSM) via Overpass API
- **Geospatial**: ngeohash for location indexing

## Development Notes

- The system uses geohashing for efficient geospatial queries
- OSM data ingestion happens on-demand when search results are thin
- Availability and pricing data is seeded with mock data for development
- All API responses include tracing headers for performance monitoring
- The search system supports tile-based optimization for large datasets

## Troubleshooting

### Database Connection Issues
- Ensure Docker services are running: `docker-compose ps`
- Check database URL in `.env.local`
- Verify Prisma client is generated: `bun run prisma generate`

### Search Not Returning Results
- Seed the database: `bun run db:seed`
- Ingest OSM data for your area: `bun run ingest:osm:city`
- Check Redis connection for caching issues

### Performance Issues
- Enable Redis caching by setting `REDIS_URL`
- Use `bun run prewarm` to cache common searches
- Check the tracing headers in API responses for bottlenecks
