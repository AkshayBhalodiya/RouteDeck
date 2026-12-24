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

## Publishing workflow, roles and audit log

Places have an editorial state, `publishState`: `DRAFT` → `IN_REVIEW` → `PUBLISHED`. **The app only sees published
places**: drafts and places in review return 404 and are left out of every list, search, saved item and itinerary
lookup. Places stored before this field existed have no value and count as published. Places created in the admin
console start as `DRAFT`. Places created by the CSV/Excel import are `PUBLISHED` unless the optional `publishState`
column says otherwise.

| Endpoint | Who | Does |
| --- | --- | --- |
| `POST /api/v1/admin/places/:id/submit` | Admin, Editor | `DRAFT` → `IN_REVIEW` |
| `POST /api/v1/admin/places/:id/publish` | Admin | `DRAFT` or `IN_REVIEW` → `PUBLISHED` |
| `POST /api/v1/admin/places/:id/unpublish` | Admin | `PUBLISHED` → `DRAFT` |
| `POST /api/v1/admin/places/:id/reject` `{ note }` | Admin | `IN_REVIEW` → `DRAFT`, the note is shown to the editor as `reviewNote` |
| `POST /api/v1/admin/places/bulk-publish` `{ ids, action: publish \| unpublish }` | Admin | Many places at once |
| `GET /api/v1/admin/places?publishState=` | Admin, Editor | Filter the admin list by state |
| `GET /api/v1/admin/places/:id/history` | Admin, Editor | Audit trail of one place |

A move that doesn't fit the current state returns 409. Edits to a published place are live at once.

**Roles.** `ADMIN` can do everything. `EDITOR` can sign in to the admin console, create and edit places, submit them for
publishing and work the place reports queue. Editors can't publish, unpublish or delete places, set a place to
`INACTIVE`, or open users, trips, destinations, notifications, imports or the audit log (403). Set a user's role in the
admin console's Users tab or with `PATCH /api/v1/admin/users/:id/role`.

**Audit log.** Every admin action is stored with the actor's email and role, the target's name and, for place edits and
state changes, the changed fields as `changes: [{ field, from, to }]`. `GET /api/v1/admin/audit-logs` accepts
`targetType`, `targetId`, `actorId`, `action` and `q` (searches email, action and target name).

## Master data: categories, tags and facilities

Place categories, tags and facilities are managed in the admin console's **Master Data** tab (Admin only). Each value
has a `value` code (UPPER_SNAKE_CASE, stored on places, can't change), a `label`, an optional `icon` (an emoji or an
icon name the app maps to its own icon set), `active` and `sortOrder`. The built-in values are created on first start;
admin edits are never overwritten.

- `GET /api/v1/meta/place-enums` returns the **active** values in sort order as `{ value, label, icon? }`.
  The response is cached for up to an hour, so changes can take that long to reach the app.
- New places, edits and imports must use active values (400 with the allowed list otherwise). A place that already has a
  value that was turned off can keep it.
- A value used by any place can't be deleted (409); turn it off instead.

| Endpoint | Who |
| --- | --- |
| `GET /api/v1/admin/master-data?kind=CATEGORY\|TAG\|FACILITY&withUsage=true` | Admin, Editor |
| `POST /api/v1/admin/master-data` `{ kind, label, value?, icon?, active?, sortOrder? }` | Admin |
| `PUT /api/v1/admin/master-data/:id` `{ label?, icon?, active?, sortOrder? }` | Admin |
| `DELETE /api/v1/admin/master-data/:id` | Admin |

## Place editor and photo uploads

The admin console edits a place in one dialog with ten tabs: Basic, Location (map pin picker; coordinates come from the
pin and can't be typed), Media, Opening hours, Entry fee, Visit info, Tags & facilities, Tips & rules, Contact & links,
and a Preview of the app page. It checks each tab before saving and shows server errors on the tab they belong to.
The map uses Leaflet and OpenStreetMap tiles; the address search and "fill address from pin" use OpenStreetMap
Nominatim from the browser.

**Photo uploads.** `POST /api/v1/admin/media` (Admin, Editor; multipart `file`) accepts JPEG, PNG or WebP up to 4 MB and
at least 600x400 px. The type and size are read from the file's bytes, not its name. It returns
`{ id, url, width, height }`. Images are stored in MongoDB (`media_files`) and served publicly by
`GET /api/v1/media/:id.ext` with a one-year immutable cache header. Photos removed from a place are not deleted from
`media_files`.

**Stricter place fields.**
- Every `media` item needs a `credit` (photographer and/or licence).
- `contactInfo.phone` must be in international format: `+`, country code, 8-15 digits in total.
- `contactInfo.website`, `website` and `bookingUrl` must be full `https://` links.

## Fetch details (place editor)

In the place editor's Basic tab, type a name and press **Fetch details**. The server searches
[Geoapify](https://www.geoapify.com/) (OpenStreetMap data) within 50 km of the chosen destination, you pick
the right place, and it suggests: category, address, map pin, opening hours, phone, website and facilities,
plus a short and long description and a photo (with its credit and licence) from Wikipedia / Wikimedia Commons.
You tick which fields to fill in; fields you already filled are not ticked. Nothing is saved until you press Save.
The place records `provider: "geoapify"` and `providerPlaceId`.

- Set `GEOAPIFY_API_KEY` in the server environment (free plan: 3,000 credits a day; each search and each
  details lookup costs 1 credit; answers are cached for an hour). The key never reaches the browser.
- Endpoints (Admin, Editor): `GET /admin/place-lookup/search?q=&destinationId=` and
  `GET /admin/place-lookup/details?placeId=`.
- Credit is required: Geoapify and "© OpenStreetMap contributors" for place data, the photo's credit line,
  and Wikipedia (CC BY-SA) if you keep its text. Ticket prices, tips and rules are not fetched.

## Free photos (Wikipedia / Wikimedia Commons)

Destinations and places without a photo get a free one from Wikipedia: the main photo of the matching
article, only when Wikimedia marks it with a free licence (CC BY, CC BY-SA, CC0 or public domain) and it
is at least 600 px wide. Each photo keeps its credit ("Author, licence, via Wikimedia Commons") and links to
its Commons page and licence. It costs nothing (no key, no paid API).

- **When:** destinations added by app search and by the admin form (if no image link is given), places added
  with "Add places" or by app search, and anything else when you press **Find free photos** on the
  Destinations page (`POST /api/v1/admin/photos/free { destinationId? }`, Admin and Editor, about 7 s per call,
  call again until `done`; `GET` the same path for the count left). Each destination and place is looked at
  once. The same button adds the missing credit to photos that are already Commons links (for example from an
  import file).
- **Your photos win:** a place's Wikipedia photos have `source: "wikipedia"` in `media`. As soon as the place
  has any photo of your own, the Wikipedia ones are removed. A destination's `imageCredit`
  (`{ text, source, sourceUrl, licenseUrl }`) is cleared when you change its image link.
- **No photo found:** the app keeps its plain picture.
- **Wikimedia's rules we follow:** thumbnails are asked at a standard width (1280 px; other widths are
  throttled), and requests send a User-Agent with a contact (`WIKIMEDIA_CONTACT`, or `APP_URL` when it is an
  https address). The app loads the photos straight from upload.wikimedia.org. Show the credit wherever the
  photo is shown.

## Data quality, verification and bulk export

**Completeness score.** Admin place responses include `completeness: { score, total, missing }`, counted over nine
sections: description (short and long), address, photos, opening hours, entry fee, visit info, tags or facilities,
tips or rules, contact or links. The Places screen shows it as "7/9" with the missing sections in a tooltip.

**Quality filters.** `GET /api/v1/admin/places` (and the export) accept `missing=hours,price,...` (places missing all
listed sections) and `unverified=true` (never verified, or last verified more than 6 months ago).
`GET /api/v1/admin/places/quality` returns the counts for each filter, using the same search, destination and state
filters as the list. Both use the same rules, so a count always matches the filtered list.

**Mark as verified.** `POST /api/v1/admin/places/:id/verify` and `POST /api/v1/admin/places/bulk-verify { ids }`
(Admin, Editor) set `lastVerifiedAt` to now, record who did it, and write an audit entry. Admin responses include
`verificationStale`. None of these fields reach the public API.

**Export (Admin).** `GET /api/v1/admin/export/places|hours|prices?format=xlsx|csv` plus any list filter. The files use the
import columns, so they can be edited and imported back. Places exports add read-only columns (`id`, `lastVerifiedAt`,
`completeness`, `missingSections`, `updatedAt`), which the import ignores. Up to 20,000 places per export.

**Import (Admin).**
- `POST /api/v1/admin/import/places?mode=update` updates places whose slug already exists, using only the filled cells.
  Without `mode=update`, existing slugs are still skipped.
- `POST /api/v1/admin/import/hours`: one row per period (`placeSlug, day, open, close`), a closed day (`closed=true`) or
  a holiday closure (`date`). Replaces all opening hours of each place in the file.
- `POST /api/v1/admin/import/prices`: one row per price (`placeSlug, isFree, label, amount, currency, feeNote`). The
  currency defaults to the destination's. Replaces the entry fee of each place in the file.
- If any row of a place has an error, that place is left unchanged. Imports go through the same validation and audit
  trail as the editor. `?dryRun=true` validates without saving.

## User reports queue

The admin console's **User reports** screen (Admin, Editor) lists the reports app users send with
`POST /api/v1/places/:id/reports`. It shows Open, Resolved, Dismissed or All, and can be filtered by type with a count for each.
For each report you can:
- **Open place**: opens it in the place editor.
- **Fix**: opens the editor on the matching tab, with the report shown above the form. After you save, the editor offers
  to resolve the report.
- **Resolve** or **Dismiss**, with an optional staff note, or **Reopen** a closed report.

API:
- `GET /api/v1/admin/place-reports?status=&type=&placeId=` adds `placeSlug`, `placeStatus`, `reporterEmail` and
  `resolvedByEmail` to each report.
- `GET /api/v1/admin/place-reports/summary?status=OPEN` returns `{ byStatus, byType }` counts.
- `PATCH /api/v1/admin/place-reports/:id { status, adminNote }` now records `resolvedBy` and writes an audit entry
  against the place (`PLACE_REPORT_RESOLVED`, `PLACE_REPORT_DISMISSED`, `PLACE_REPORT_REOPENED`), so it shows in the
  place's history.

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

`GET /api/v1/meta/place-enums` (public, cacheable for an hour) returns `[{ value, label }]` lists (categories, tags and
facilities also carry `icon` when one is set) for `categories`, `tags`, `facilities`, `timeOfDay`, `days`, `statuses`, `reportTypes`, `itineraryItemTypes` and `months`.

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
