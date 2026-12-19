# RouteDeck Backend (Node.js + TypeScript + NestJS + MongoDB)

RouteDeck is an AI-powered travel-planning REST API backend built with **Node.js**, **TypeScript**, **NestJS**, and **MongoDB** (Mongoose), documented with **Swagger / OpenAPI**.

## Quick Start

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment**
   - Ensure `MONGO_URI` is set in `.env` (see `.env.example` for all supported variables).

3. **Seed initial Admin & Destinations**
   ```bash
   npm run seed
   ```

4. **Run the server**
   ```bash
   npm run start:dev
   ```
   - **API Base URL**: `http://localhost:3000/api/v1`
   - **Swagger Docs URL**: `http://localhost:3000/api/docs`

5. **Run End-to-End Tests**
   ```bash
   npm run test:e2e
   ```

## Admin bulk import (CSV / Excel)

The Admin Console (`/admin/`) can create destinations, places & attractions, trips and itineraries from a `.csv` or `.xlsx` file
(max 5 MB, 2000 rows). Use **Import CSV / Excel** on the Destinations and Places tabs, **Import Trips** / **Import Itineraries**
on the Trips tab, or **Import CSV / Excel** inside a trip's *Manage* dialog to load an itinerary into that trip.
Each import dialog offers a downloadable template (Excel templates include a *Help* sheet that explains every column),
a **Validate** step that checks every row without saving, and a per-row report of what was created, skipped or rejected.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/admin/import/templates/:entity?format=xlsx\|csv` | Template for `destinations`, `places`, `trips` or `itineraries` |
| `POST /api/v1/admin/import/destinations` | Multipart `file`; rows whose slug already exists are skipped |
| `POST /api/v1/admin/import/places` | Destination by `destinationSlug`/`destinationId`; rows whose slug already exists are skipped |
| `POST /api/v1/admin/import/trips` | Owner by `ownerEmail`/`ownerId`, destination by `destinationSlug`/`destinationId` |
| `POST /api/v1/admin/import/itineraries` | One row per item; missing days are created; `placeSlug` links an item to a place. Optional `?tripId=` applies all rows to one trip |

All import endpoints accept `?dryRun=true` to validate without writing.

## Removed place fields: `ticketRequired`, `ticketPrice`, `localCurrency`, `estimatedVisitMinutes`

Places no longer have ticket, currency or visit-duration fields (destinations keep their `localCurrency`). The API stops
returning them and rejects them on create/update. To also delete them from documents already stored in MongoDB, run once
(with `MONGO_URI` pointing at the database):

```bash
npm run migrate:remove-place-fields
```
