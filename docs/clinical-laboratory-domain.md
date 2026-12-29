# Clinical laboratory domain configuration (live overview)

Human-readable configuration overview of the **Clinical laboratory** vertical built in Setup on top of the CoreEngine platform kernel. Modeled on [`supabase/domains/sales/README.md`](../supabase/domains/sales/README.md), this document describes the **live database** (`test_restore_smoke` on `localhost:5434`, `POSTGRES_DB` in `supabase/.env`) — **53** registered entities, multi-site Locations, LIMS workflows (orders → work orders → worklists / parameter results), and Sales/Pricing catalogs.

This is a **live Setup overview**, not a first-class `--domain` pack under `supabase/domains/` (see [`domain-packs.md`](./domain-packs.md)).

---

## Locations (multi-site details)

CoreEngine separates **Location** (site partition / ACL scope on `public.app_locations`) from **Region** (catalog geography on `crm_schema.region`). Full rules: [`locations.md`](./locations.md).

### Configured sites (`public.app_locations`)

| Location | Code | Active | Catalog Region (`region` M2O) | Address | Contact |
|----------|------|--------|-------------------------------|---------|---------|
| **Default** | — | Yes | — | — | — |
| **Como** | `CO` | Yes | **Lombardy** | — | — |
| **Milan** | `MI` | Yes | **Lombardy** | Grundstrasse 13, 6343 Milan, Italy | Phone `12345678`, `milan@gmail.com` |

- **Catalog regions** present in `crm_schema.region`: **Lombardy**, **Piemont**, **Liguria** (all active).
- The `location` Platform object also carries an M2O `in_house_transfer` field in this tenant alongside `region`.
- Site codes (`CO`, `MI`) feed Auto Number `{LOC}` tokens when configured.

### Share between locations (observed live flags)

| Scope | `shareAcrossLocations` | Entities |
|-------|------------------------|----------|
| **Site-scoped** (isolated per Location via `location_id`) | `false` | `equipment`, `equipment_set`, `equipment_parameter`, `equipment_test`, `worklist`, `transfer`, `transfer_item`, `work_order_item_param` (plus Platform `location`, `files`) |
| **Shared across locations** (visible in every site) | `true` | Lab catalogs (`test_group`, `test`, `specimen`, `method`, `unit`, `test_parameter*`, `test_status`, `option`, `test_option`), `profile`, `patient`, `region`, `referring_provider`, `order` / `order_item` / `order_status`, `work_order` / `work_order_item` / `work_order_status`, Sales & Pricing (`account`, `contact`, `item*`, `price_group`, `campaign`, `promotion`, `message`, `incoming_message`) |

> **Observed posture note:** `patient`, `order`, and `work_order` currently have `shareAcrossLocations: true` in this DB. [`locations.md`](./locations.md) and [`domain-packs.md`](./domain-packs.md#backendconfigshareacrosslocations) recommend keeping PII / patient-scoped objects site-partitioned unless cross-site visibility is intentional. Review before production cutover.

---

## Entity groups

### Clinic

| Entity | Label | Display template | Key fields / M2Os |
|--------|-------|------------------|-------------------|
| `patient` | Patient | `{{last_name}} {{first_name}}` | `first_name`, `last_name`, `gender`, `date_of_birth`, `phone`, `email` |
| `region` | Region | `{{name}}` | `address`, `active` |

### Lab catalog

| Entity | Label | Display template | Key fields / M2Os |
|--------|-------|------------------|-------------------|
| `test_group` | Test group | `{{name}}` | `code`, `parent_group_id` (self-M2O) |
| `test` | Test | `{{description}}` | `code`, `description`, `tat_days`, `profile`, `specimen_id`, `method_id`, `test_group_id`, `report` (M2O `doc_template`) |
| `specimen` | Specimen | `{{code}}` | `code`, `container_type`, `storage_conditions`, `volume_required` |
| `method` | Method | `{{name}}` | `description` |
| `unit` | Unit | `{{code}}` | `code`, `category` |
| `test_parameter` | Test parameter | `{{code}}` | `code`, `description`, `group`, `sort`, `entry_mode`, `test_id`, `unit_id`, `option` |
| `test_parameter_reference` | Test parameter reference | `{{name}}` | `parameter`, `equipment_set`, `option`, `ref_low`, `ref_high`, `references` |
| `test_parameter_reference_version` | Test parameter reference version | `{{source_reference}} v{{version}} {{ref_low}}–{{ref_high}}` | Frozen catalog snapshot: `source_reference`, `version`, `parameter`, `equipment_set`, `option`, `ref_low`, `ref_high`, `references`, `is_active`, `captured_at`. Unique `source_reference` + `version`. Lab roles read; Integration creates. |
| `test_parameter_interpretation` | Test parameter Interpretation | `{{name}}` | `parameter`, `value`, `ref_low`, `ref_high`, `is_normal` |
| `test_parameter_value` | Test parameter value | `{{value}}` | `test_parameter_id`, `value`, `sort_order`, `external_id` |
| `test_status` | Test status | `{{code}}` | `code`, `description`, `sort_order`, `status_type` |
| `option` / `test_option` | Option / Test option | `{{name}}` | Demographic/clinical options (`age_from`, `age_to`, `gender`, `pregnancy_from`/`to`, `not_print`) linked to `test` |

### Lab operations

| Entity | Label | Display template | Key fields / M2Os |
|--------|-------|------------------|-------------------|
| `equipment` | Equipment | `{{code}}` | `code`, `type`, `manufacturer`, `model`, `serial_number`, `status`, `description`, `location_id` |
| `equipment_set` | Equipment set | `{{code}}` | `code`, `description`, `equipment_id`, `report`, `location_id` |
| `equipment_test` | Equipment Test | `{{name}}` | `equipment_set`, `test` |
| `equipment_parameter` | Equipment parameter | `{{code}}` | `code`, `equipment`, `parameter` |
| `profile` / `profile_equipment` | Profile / Profile Equipment | `{{name}}` | `active`, M2M `equipment` via `profile_equipment` (`profile_id`, `equipment_id`) |
| `worklist` | Worklist | `{{name}}` | `equipment_set`, `test`, `start_date`, `end_date`, `location_id` |

### Order management

| Entity | Label | Display template | Key fields / M2Os |
|--------|-------|------------------|-------------------|
| `referring_provider` | Referring provider | `{{name}}` | `specialty`, `commission`, `region`, `phone`, `email` |
| `order` | Order | `{{name}}` | `order_date`, `order_status_id`, `patient`, `account`, `referring_provider_id`, `total_amount`, `note`, `location_id` |
| `order_item` | Order Item | `{{name}}` | `order_id`, `item_id`, `variant`, `specimen`, `quantity`, `unit_price`, `sub_total`, `urgently`, `status`, `external_id`, `location_id` |
| `order_status` | Order Status | `{{name}}` | `description`, `sort_order`, `status_type` |
| `work_order` | Work order | `{{name}}` | `order_id`, `patient`, `account`, `work_order_status_id`, `due_date`, `location_id` |
| `work_order_item` | Work order item | `{{name}}` | `work_order_id`, `order_item_id`, `test_id`, `specimen`, `specimen_id`, `option`, `test_status_id`, `worklist`, `allocation`, `source`, `external_lab`, `external_id`, `urgently`, `note`, `location_id`. Location is the current / receiving site. A Work order item belongs to at most one Worklist. |
| `work_order_item_param` | Work order item param | `{{name}}` | `work_order_id` (`work_order`), `item` (`work_order_item`), `worklist`, `parameter`, `reference` (live catalog), `reference_version` (frozen snapshot), `result`, `result_json` (sensitivity matrix: `results[]` of `patogen` / `pharmacy` / `resistance`, plus `notes[]`). Unique `item` + `parameter`. Automation **Stamp Worklist from Item** copies `item.worklist`. Automation **Fill Work Order from Item** calls Activepieces External Flow `fill_param_work_order`, which copies `item.work_order_id` when `work_order_id` is empty. Clearing Worklist on the parent Work order item fires **Clear param Worklist**, which nulls Allocation, sets Test Status **Rescheduled**, and calls External Flow `clear_param_worklist` to null related param `worklist`. Deleting the Worklist Set-Nulls the item lookup and fires the same automation. |
| `work_order_status` | Work Order Status | `{{name}}` | `description`, `sort_order`, `status_type` |

### Sales, Pricing & Logistics

- **Sales:** `account` (with `price_group`), `contact`, `message` / `incoming_message` (`rowLevelSecurity: "owner"`).
- **Pricing & catalog:** `item_group`, `item`, `item_test` (maps commercial `item` → lab `test`), `item_variant` / `variant`, `price_group`, `item_price`, `campaign`, `promotion`.
- **Logistics:** `transfer` / `transfer_item` (site-scoped inter-site / in-house transfers). Completing a Transfer fires Setup automation **Mark items Transferred**, which calls Activepieces External Flow `generate_transfer_deliveries`. Destination staff receive specimens on the Work order item **Receive specimen** list by scanning `specimen_id`.
- **Platform:** `location`, `files`, DocEngine `doc_template` / `doc_template_snapshot` / `doc_value` / `doc_value_set`, `users`, `roles`, `Setting`, `user_setting`, `recent_record_views`.

---

## Operational flow

```mermaid
flowchart LR
  Location[Location_site] -->|region_M2O| Region[Region_catalog]
  Order[order] --> WorkOrder[work_order]
  WorkOrder --> WorkOrderItem[work_order_item]
  EquipmentSet[equipment_set] --> Worklist[worklist]
  Worklist --> WorkOrderItem
  Test[test] --> WorkOrderItem
  Specimen[specimen] --> WorkOrderItem
```

1. **Order intake:** An `order` (patient, account, referring provider) holds commercial `order_item` lines (linked to `item` → `item_test` → `test`).
2. **Work order creation:** Creating/updating a `work_order` with `order_id` copies `patient` and `account` from the parent Order via BFF hook `applyWorkOrderFromSalesOrder`.
3. **Specimen labeling:** Creating/updating a `work_order_item` fills `specimen_id` from `work_order.name + specimen.name` via `applyWorkOrderItemSpecimenId`.
4. **Reference versions:** Creating or updating a `test_parameter_reference` fires Setup automation **Snapshot parameter reference**, which calls Activepieces External Flow `snapshot_parameter_reference`. The flow reads the live catalog row through the BFF and POSTs a new `test_parameter_reference_version` only when a clinical field changed (`parameter`, `equipment_set`, `option`, `ref_low`, `ref_high`, `references`, `is_active`). Published versions stay frozen; later catalog edits do not rewrite them.
5. **Work Order reports:** Detail action **Generate report** calls Activepieces External Flow `test_results`. The flow generates one PDF per DocEngine template used by **Verified** Work Order items (`test.report`), skips Verified tests with no template, attaches only missing files named `{template name} {Work Order name}.pdf` with the template name as the file title, and returns a merged preview of every PDF attached to the Work Order. Existing group PDFs are reused. Map patient header fields from the Work Order (`patient`, `patient.gender`, `patient.date_of_birth`). Map Order and Order Date from `order_id.name||name` and `order_id.order_date||date_created` so Work Orders without an Order still print the Work Order number and created date. Map the Parameter table from `work_order_item_param_work_order_id` and pass `relatedInclude` for the current group's Work Order items and their `work_order_item_param` ids so each grouped PDF includes every matching parameter row. **Bac test result** maps Pivot Table from `work_order_item_param_work_order_id.result_json.results` with row `pharmacy`, column `patogen`, value `resistance`, aggregation `first`.
6. **Worklist & parameter generation:** Creating a `work_order_item` with an empty Test Status sets **Processing**. Work order item list **Create Worklist** calls Activepieces External Flow `generate_worklist`, which creates the Worklist and stamps selected items whose Test Status type is **Ready for processing**, whose Location matches the selected Location, and whose Worklist is empty. Creating a `worklist` for an `equipment_set` fires Setup automation **Generate Worklist items**, which calls Activepieces External Flow `generate_worklist_items`. The flow stamps `worklist` on `work_order_item` records whose Test Status type is **Ready for processing**, whose Location matches the Worklist Location, and whose Worklist is empty, then sets those items to **Processing** so the same Work order item is not added to another Worklist. Rack position is stored on `allocation`. It matches `test_parameter_reference` by Equipment set + Parameter + Work order item Option (prefer `is_active`). If Option is empty, it uses the single remaining match; if several remain, it leaves Reference empty. It resolves `reference_version` as the latest snapshot for that Reference (creating version 1 from current catalog values when none exists), then upserts `work_order_item_param` (`POST /api/v1/work_order_item_param?upsert=true&by=item,parameter`) with `work_order_id`, `reference`, and `reference_version`, including leftover rows with an empty Worklist. Param create/update stamps `worklist` from `item.worklist`. Param create/update with an empty `work_order_id` also fires Setup automation **Fill Work Order from Item**, which calls Activepieces External Flow `fill_param_work_order`. Each param stores `worklist` so the Worklist page can list every parameter result for the run. Clearing Worklist on a Work order item fires Setup automation **Clear param Worklist**: Allocation is emptied, Test Status becomes **Rescheduled**, and Activepieces External Flow `clear_param_worklist` sets `worklist` to null on every related param. Hover on `reference_version` shows the frozen compact range, not the live catalog. Refresh the Worklist page after create; generation is asynchronous.
7. **Transfer and receive:** Setting a `transfer` Status to **Completed** fires Setup automation **Mark items Transferred**, which calls Activepieces External Flow `generate_transfer_deliveries`. The flow PATCHes each related Work order item: `source` = Transfer Source, `location_id` = Transfer Destination, Test Status **Transferred**. Refresh Work order item after save; the flow is asynchronous. Nav **Receive specimen** opens Work order items at the current Location with Test Status **Transferred**. Scanning `specimen_id` sets those items to Test Status **Delivered**.

---

## Roles

Configured in `public.app_roles`:

- **Administrator** (`is_admin: true`)
- **Clinician**
- **Reception**
- **Phlebotomist**
- **Sales Manager**
- **Pricing Manager**
- **Integration**

---

## Compliance note

Like the Clinic and Pricing starter packs, this configuration is a domain starter/deployment overview — **not** a HIPAA, GDPR, or SOC 2 certification. See [`compliance-posture.md`](./compliance-posture.md).

---

## How this was captured

Inventory was read directly from Postgres database `test_restore_smoke` (`public.entities`, `public.fields`, `public.app_locations`, `public.app_roles`, `crm_schema.region`). Re-run a read-only query against the active customer DB when Setup changes to keep this overview current. Exporting a git-versioned pack (`npm run platform:export-pack`) is a separate step and out of scope for this document.
