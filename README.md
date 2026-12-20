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

Places no longer have these flat ticket, currency or visit-duration fields (destinations keep their `localCurrency`).
Use the structured `entryFee` and `visitDuration` objects described below instead. The API stops
returning them and rejects them on create/update. To also delete them from documents already stored in MongoDB, run once
(with `MONGO_URI` pointing at the database):

```bash
npm run migrate:remove-place-fields
```

## Place details

`GET /api/v1/places/:id` returns the place plus these optional sections. **A section that has no data is left out of the
response**, so the app can hide it.

| Field | Shape |
| --- | --- |
| `shortDescription` | string |
| `status` | `ACTIVE` \| `TEMPORARILY_CLOSED` \| `PERMANENTLY_CLOSED`, with optional `statusNote` |
| `media` | `[{ url, caption, credit, isCover, order }]`, sorted by `order`, exactly one `isCover` |
| `images` | `[url]`, the cover first. **Deprecated**, kept for one release alongside `media` |
| `openingHours` | `{ timezone, weekly: [{ day, closed, periods: [{ open, close }] }], specialDays: [{ date, closed, periods, note }], note }` |
| `entryFee` | `{ isFree, prices: [{ label, amount, currency }], note }` |
| `visitDuration` | `{ minMinutes, maxMinutes }` |
| `bestTimeToVisit` | `{ timeOfDay: [..], months: [1-12], note }` |
| `tags`, `facilities` | fixed enums (see `/meta/place-enums`) |
| `tips`, `rules` | `[string]` |
| `contactInfo` | `{ phone, email, website }` |
| `bookingUrl`, `reviewCount`, `lastVerifiedAt` | string, number, ISO date |

Times are `HH:mm` in the place's `openingHours.timezone` (the destination's timezone when not set). A period whose `close`
is earlier than `open` runs past midnight. The app works out "open now" itself. Places deleted in the admin
(`INACTIVE`) return 404.

`GET /api/v1/meta/place-enums` (public, cacheable for an hour) returns `[{ value, label }]` lists for `categories`, `tags`,
`facilities`, `timeOfDay`, `days`, `statuses`, `reportTypes`, `itineraryItemTypes` and `months`.

### Place lists

`GET /api/v1/places/search` and `GET /api/v1/destinations/:id/places` return a light summary:
`{ id, name, category, status, coverImage: { url, caption }, rating, isFree, visitDuration, distanceKm }`.

| Query | Meaning |
| --- | --- |
| `tags=HISTORY,SUNSET` | has **any** of the tags (comma list or repeated param) |
| `isFree=true\|false` | by `entryFee.isFree` |
| `openOn=TUE` | open on that weekday (closed places and places with no hours are excluded) |
| `maxDurationMinutes=60` | the shortest visit fits in N minutes |
| `sort=rating\|popularity\|distance` | default `rating`; `popularity` = `reviewCount`; `distance` needs `latitude` & `longitude` |

## Itinerary

- `POST /trips/:id/itinerary/items` with `{ dayId, placeId }` fills `name`, `latitude`/`longitude`, `locationName` and
  `durationMinutes` from the place (`type` becomes `PLACE`). With a `startTime` and no `endTime`, `endTime` is worked out
  from the duration. `order` inserts at that position.
- Move an item: `PUT items/:itemId` with `{ dayId, order }`, or `PATCH reorder` with
  `{ moves: [{ itemId, dayId, order }] }` (the old `{ dayId, itemIds }` form still works). Both days are renumbered 1..n.
- Validation errors name the field: `endTime must be later than startTime`; a day `date` must be inside the trip dates.
- Item responses and `GET itinerary` include `warnings: [{ code, itemId, message }]` with `PLACE_CLOSED`,
  `TIME_OVERLAP` or `OUTSIDE_HOURS`. Warnings never block saving.
- `DELETE days/:dayId` renumbers later days and returns `{ deletedDayId, days: [{ id, dayNumber }] }`.
- `POST items/:itemId/duplicate` and `POST days/:dayId/duplicate` copy right after the original (a copied day has no date).
- `GET itinerary/share` (owner/editor) returns `{ token, url, createdAt }`, a public read-only link to
  `GET /api/v1/shared/itineraries/:token` (trip basics, destination and days; no members, notes or expenses).
  `DELETE itinerary/share` turns the link off.

## Place reports

`POST /api/v1/places/:id/reports` (login required) with
`{ type: WRONG_HOURS | WRONG_PRICE | CLOSED | WRONG_LOCATION | OTHER, message }`. `message` (max 1000) is required for
`OTHER`. Limits: 10 requests per hour per client, 5 reports per hour per user, and one report per place and type per
user per day (409). Admins review them with `GET /api/v1/admin/place-reports?status=&type=&placeId=` and
`PATCH /api/v1/admin/place-reports/:reportId` `{ status: OPEN | RESOLVED | DISMISSED, adminNote }`.
