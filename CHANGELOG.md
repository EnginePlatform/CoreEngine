# Changelog

Notable changes to CoreEngine. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

There is **no published release** and no long-term support line yet. Install and upgrade from the default branch (`main`) using [`docs/upgrading.md`](docs/upgrading.md) (pull → kernel migrate → rebuild). History from before this file is `git log` on `main`. When a version tag is published, its notes will be added below.

## [Unreleased]

### Changed

- System `location_id` is editable (not read-only) on every object. Apply kernel migration `202612240002`. Admin or Access all locations may reassign Location; scoped users still cannot persist a Location change.

### Added

- Saved list and report filters can use **Session user** (`$CURRENT_USER`) on Owner and other user lookups, and **Session location** (`$CURRENT_LOCATION`) on Location lookups.
- Related-list filters support **Has records** / **No records**.
- Role matrix file flags: **See / Upload / Change / Delete files**. Apply kernel migration `202612230001`.
- Collection lists hide inactive rows by default when the object has `is_active`. Request inactive with an `is_active` filter, or all rows with `includeInactive`.
- Persist Location **In-house transfer**. Apply kernel migration `202612240001`.
- Completing a Transfer sets related Work order items to Transferred at the destination, with Source copied from the Transfer, via Setup automation and Activepieces External Flow `generate_transfer_deliveries`. Receive specimens by scanning the Work order item list.
- List Location lookups can scope by the session Location’s catalog Region.
- Setup automations can set related M2O fields with one-hop paths such as `item.test_status_id`.
- Barcode scan lookup can match a related path, and setFields apply to every matching record.
- Contributor guide ([`CONTRIBUTING.md`](CONTRIBUTING.md)), code of conduct, pull request template, and this changelog.
- Regions upgrade backfill (`202611300006`): seed **Default** region, stamp legacy `NULL` `region_id` rows, assign home region to users lacking scope, grant `access_all_regions` to platform-admin users. See [`docs/upgrading.md`](docs/upgrading.md#regions-teams--multi-site-upgrade).

### Removed

- Live lab objects **Delivery** and **Delivery Item**. Source now lives on Work order item; destination staff receive specimens on the Work order item **Receive specimen** list.
- Live lab Work order item **Destination**. Location is the current / receiving site. Transfer Completed still writes Location from Transfer Destination.
