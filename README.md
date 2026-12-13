# Booking Widget SaaS

An independent, multi-tenant booking form platform for businesses using Squeegee. This project is **not connected to NI Bin Guy**.

## Status
The dedicated Supabase database for this project is created and its five tables have RLS enabled. BookingKit is free during its initial launch; Stripe billing is deferred. The production Squeegee connector remains **disabled** until verified. The Netlify dashboard now checks the database connection before showing it as ready.

## Design goals
- Each business has a private account and customisable services, form colours, coverage and contact requirements.
- A copy-and-paste script embeds the form on an approved business website.
- All Squeegee credentials stay on the server, encrypted at rest; no keys in the browser or GitHub.
- No subscription or payment details are required during the free launch. Booking access still requires verified integration and scheduling.
- Booking completion is only shown when Squeegee confirms creation; failure states never imply success.
- Tenant isolation is enforced with both application checks and Supabase RLS.

## Setup
1. Deploy as a separate Netlify site (do not attach the NI Bin Guy site). The build runs `npm run build` and publishes only `dist/`, never backend source or SQL.
2. Independent Supabase project: `BookingFormSqueegee` (`cksuskwvrqulxaeeijpw`), Ireland region. Its schema is already installed; do not rerun setup SQL on another database.
3. Set Netlify Functions environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server only)
   - `BOOKING_ENCRYPTION_KEY` (32 random bytes, base64; server only)
4. In the **new** Supabase project, configure Auth → URL Configuration: Site URL `https://bookingformsqueegee.netlify.app`, and Redirect URL `https://bookingformsqueegee.netlify.app/dashboard.html`. Without this, email signup confirmations may point to localhost or be rejected. The dashboard handles the implicit login confirmation fragment and removes tokens from the address bar.
5. Visit `https://bookingformsqueegee.netlify.app/dashboard.html` to register a business and customise its form. Account creation is pending end-to-end validation through Supabase confirmation email.
6. Add its production Squeegee API credentials and verify the live adapter *before* enabling real bookings.
7. Defer all payment-model work until after the free launch. The existing subscription table and historical records remain unchanged, but free accounts do not read or create subscription records.

### Important
The connected Squeegee API has limited public technical documentation. The production adapter will remain deliberately fail-closed until the actual customer/job API contract has been verified with a test account. A copied script must never be described as fully operational before this step.

The repository is currently public: do not commit passwords, API keys, customer data, or Stripe secrets.

## Form designer

After verifying the Squeegee key, load the business's service catalogue and add the services you want on the website. Existing options retain their independent website IDs and saved mappings. Each imported option requires an explicit price and frequency. Existing one-off, weekly and four-weekly options are preserved. Choose one-off or a repeat interval of 1–365 days, weeks or months. A valid explicit frequencyType/frequencyInterval returned by the service endpoint is prefilled; missing or unsupported fields require manual selection. Service names are never used to guess prices or cadence. Account-level predefined frequencies/rounds and live recurring-job API behavior must be verified separately before enabling writes. Save to update the embedded form preview. Public booking submission stays disabled until the production connector and scheduling rules are ready.

## Supervised job test (beta)

The owner-only dashboard offers **one** explicit Squeegee test per business, and only for a matched existing customer with zero existing jobs. It requires verified API access, a service selected directly from the current Squeegee catalogue (no website mapping required), a fresh complete customer scan, a read-only job inspection, and a permanent unique reservation in `public.supervised_test_jobs`.

The test sends at most ONE Squeegee `POST /customers/:id/jobs` with `price: 0`, `frequencyType: 'adhoc'`, **no appointment date and no job group**, and unmistakable DO NOT VISIT / CLEAN / INVOICE notes. The proposed preview date is not submitted. It then checks whether one matching zero-price job appears via GET. On any ambiguity, it locks the attempt as uncertain; **never auto-retry**. This is a real Squeegee record and may still trigger downstream notifications, so the owner must click an explicit authorisation control.

General public booking writes and automatic scheduling remain disabled until their safety and integration tests are finished. Billing is deferred.

### Booking form layouts

Each business can keep the existing service cards, show one compact service dropdown, or use two dependent dropdowns (group then frequency). For grouped layouts, every service needs an explicit customer-facing group such as Black, Blue, Domestic or Commercial. Owners can choose the two- or three-dropdown grouped layout directly in the booking form layout menu and rename the dropdown labels. When the selected group has exactly one configured subcategory, that subcategory is selected automatically; otherwise the customer chooses it. In that mode, each booking option has an explicit owner-defined subcategory (for example Household, Commercial under 360L, Commercial 660L, Commercial 1100L); no bin sizes are inferred or hardcoded. Only the subcategories and frequencies configured for the chosen colour are displayed. Existing two-dropdown settings and all saved service IDs, prices and dates are unchanged until the owner enables this option. Customers select a configured service ID; the server still determines the price, cadence and Squeegee mapping. Group names and layout settings do not change integration IDs or billing. All four layout choices now support multiple service lines and a quantity on each line. The public form shows a live price summary and subtotals by frequency. Requests use one contact and a basket of service IDs, quantities and required customer-reported next bin emptying dates. Dates must be valid UK calendar dates between today and the next 90 days; each row's quantity shares that date. Repeated IDs are combined only if their emptying dates also match. Prices and frequencies are validated on the server from saved settings. A collection date is not a verified or confirmed cleaning appointment: the future write connector must separately establish actual cleaning availability. Limits: 20 lines and 100 items per request. Existing single-service owner diagnostics remain unchanged. The public Squeegee write connector is still disabled and must be implemented and verified to create all basket items safely before public booking submission is enabled.

### Flexible presentation settings

Existing businesses retain their current layout and defaults. Grouped forms can choose any order of colour/group, optional type/size and frequency. Each level can be a dropdown or labelled selection buttons, with a visual bin-button option for the colour/group. Every downstream option is filtered from actual configured services; the final selection is an exact website service ID. Owners can select automatic/hidden single choices, put contact details before or after the bins, use a single page or a step-by-step form with review, and choose font, light background, corner and primary-button presets. Accent colour is still configurable. These settings only change presentation: server pricing, required emptying dates, mappings and production write gates are unchanged.

### Dashboard navigation

The business workspace is organised into Overview, Services, Layout, Appearance, Squeegee, Testing, Website and Preview tabs. The four configuration tabs share one settings form and save action. Switching tabs does not reset unsaved service drafts. Connection refreshes preserve the current business's draft, and switching business or signing out prompts before discarding it. Preview shows the last saved configuration; save changes first. Validation reveals the tab containing the invalid field. This changes dashboard navigation only, not booking submissions or Squeegee write permissions.

### Stage 4: production booking engine (public writes locked)

The production migration is tracked in `supabase/migrations/20261129120900_stage4_production_booking_ledger.sql`. On a fresh dedicated project, apply the initial `schema.sql` before this migration. On the current BookingFormSqueegee project this migration is already applied; do not run it twice.

The Testing tab includes the owner-only multi-bin preview, activation status, disable control and recent booking history. The preview checks current account service mappings and customer identity using GET only. The public widget and submit endpoint remain disabled. Global connector readiness, scheduling readiness, verified credentials, service mappings and an exact approved configuration revision must all pass before activation. Saving settings or replacing the credential invalidates an earlier revision approval.

The production engine reserves all bin jobs in one SQL transaction; every external POST is marked attempted before transmission. A failure, timeout or ambiguous response holds the booking. Verified job IDs are preserved; a different reference with the same basket cannot be used to retry. The same-service overlap on an existing customer is held for review; repeated bins selected within a single booking are separate jobs. No automated retries or live scheduling are enabled. Booking-level processing claims can remain locked after an interrupted function, requiring owner reconciliation (not deletion/retry).

Squeegee customer readback can confirm a job's ID, service, price and group, but currently does not verify its first appointment or recurrence. Stage 5 must establish a business-specific scheduling resolver and readback/verification method. The public API frequency `dayOfMonth` is not assumed equivalent to the designer's months option. Until verified, monthly and dated scheduling remain held. Additional real customer/job tests require explicit owner approval.

### Controlled scheduled test

The owner-only Testing tab creates a dedicated, contact-free test customer using an unused address the owner controls. Select current account services and a non-operational test group, and two dates at least seven days ahead. Each of four zero-price jobs requires separate explicit approval. A unique tenant ledger and revision compare-and-set prevent repeating writes. The API checks job identity, service, price and group; manual observations record actual appointment date, recurrence and group. Squeegee controls duration; it is not a booking verification requirement. A recorded observation mismatch can be corrected on the existing job after a fresh read-only identity check; ambiguous writes remain locked. the owner must inspect and clean up records manually. The test does not activate the public connector. Apply the scheduled-test ledger migration before using this feature.

### Normal business setup

Connect Squeegee, map services to customer-facing options, set prices and frequencies, choose a layout and optional comments and terms, preview the form, and embed it on the business website. The Testing tab contains optional developer diagnostics, not normal onboarding requirements. Terms can be text, an HTTPS link, or both; when enabled the server requires acceptance of the current configured terms version and stores acceptance in the booking payload. Disabled terms remain private. A URL-only configuration records the URL and configured version, not a copy of the external page. Public booking activation is still locked pending integration verification.

The signed-in Preview tab now submits the actual customer-facing form as a read-only test. The same server booking validation, service catalogue, customer matching and job planner run behind owner authorization, including terms validation if enabled. The same-origin frame message bridge does not send credentials or make public submissions. A test never reserves or writes a booking, sends a message, or creates a charge. First cleaning dates are still unverified until the business scheduling policy is implemented.

### Free launch policy

All BookingKit features are free during the initial launch. No payment method, trial expiry or subscription record is needed for account creation, form setup, previews or future live bookings. The user's own Squeegee account and any associated third-party fees remain separate. Existing cleaning prices are untouched. The legacy subscription table and entitlement helper remain dormant for a future paid-model design; no live route reads or writes that table. Changing the business model later requires an intentional new release and clear notice to businesses. All safety gates, ownership checks, rate limits and Squeegee write restrictions remain in force.

### Stage 5: configurable scheduling (read-only first)

The Scheduling tab sets a business's cleaning delay (same day through six days after emptying), a weekly or 2–8-week rota, the Monday starting week 1, same-day booking policy, and the exact current Squeegee job group for each weekday in each cycle week. Unmapped days and explicitly blocked cleaning dates require review; no automatic holiday shifts are assumed. A round map is cleared on a changed API credential. The owner preview calculates proposed first cleaning dates and group labels per bin using saved rules and the current Squeegee catalogue. The rota is not exposed to public visitors. Initial support is one round per weekday in each cycle week, with a common delay for all services; postcode-dependent or service-dependent rounds and holiday shifts require additional rules. These proposals do not prove the API creates the expected recurrence or appointment. Production readiness stays false and no new Squeegee writes are permitted through the public form.

### Stage 5: guarded booking writer integration

The same server-owned round resolver now supplies the first cleaning date and Squeegee group for the writer, with a check that a recurring job stays in that fixed group throughout the rota. Current service and group IDs are checked before the owner can approve the exact configuration revision. Preview remains read-only. The global connector and released scheduling contract are still disabled until controlled platform tests have been manually verified; businesses are not required to repeat platform tests. Only cadences explicitly supported by that future release may be activated. A successful Squeegee POST and unique new-job readback under a tested contract may confirm creation, but cannot independently verify the appointment or recurrence; customers are told the schedule was requested and the business will confirm cleaning dates. Partial or uncertain writes stay locked. Untouched pending test dates can be moved forward before recurring testing begins, preserving prior actual job evidence. The simplified observation button requires the owner to inspect the actual job and confirm the displayed values; different values can still be recorded.

### Backup-based round detection (native Squeegee .sqg)

Scheduling supports an optional recommended backup mode. The owner selects the existing 1–8-week rota period (default 4), uses a verified Squeegee connection, and chooses a native .sqg archive no larger than 65 MB from the past 28 days. An isolated browser worker lists the archive and extracts the dated data JSON (up to 500 MB), reads only scheduling-relevant records, and returns aggregate UK postcode sectors, repeat slots and current round IDs. No archive, customer identifiers, full addresses, emails, financial or transaction details are uploaded or stored by BookingKit. Only approved aggregate rules are saved with the form settings. The 7-Zip decoder is served locally; its public upstream WASM is downloaded at build time and checked against its pinned Git blob hash. No backup data goes to the decoder provider.

The detector uses current active recurring jobs with the numeric weekly frequency type 2, matching stable job and occurrence IDs and recent scheduled due dates. A cell requires at least three distinct active customers and exactly one detected group; conflicting or sparse cells are not suggested. More than one round per weekday can be supported by distinct postcode sectors. The owner reviews and approves individual suggested rules before saving. The server checks all chosen group IDs against the connected tenant's current Squeegee catalogue. A changed credential clears saved rules. Booking preview uses the postcode sector, calculated cleaning day and rota week; unknown areas, stale backups, conflicting recurring cycles and unavailable dates stay held rather than guessed. The inferred geography is not a guarantee of coverage, nor an independent verification of the Squeegee appointment. Street-level matching, automatic cycle-length discovery, full backup format variants and bank-holiday inference are not included. The original manual scheduling mode remains available. The public connector and schedule contract remain locked.

### Business-owned email templates and Resend

Emails are optional during the free launch. Each business verifies its own domain in Resend and creates a sending-access API key, then saves its sender name, sender address and business notification email in the Emails tab. Three independent templates have editable HTML and subjects, a default design, sample preview and variable insertion. Save first, then explicitly send a sample to the confirmed account email. Resend accepting the sample confirms API acceptance, not inbox delivery. An accepted sample is required before production notifications are queued. Changing a key or sender requires a new sample. No platform-wide Resend key is used; encrypted credentials are stored in server-only tables. Businesses are responsible for their own Resend allowance and charges.

The existing migration 20261213001039_booking_email_integration.sql was applied to the dedicated BookingFormSqueegee project. Its state-change trigger queues at most one notification of each enabled kind for each completed production booking. Failed bookings queue only the business review alert. The scheduled worker processes pending notifications in bounded batches every five minutes when the production connector is released. It claims a delivery before sending, uses a stable provider idempotency key, and never automatically repeats an attempted or uncertain send. It does not create or retry any Squeegee jobs. Configuration changes skip pending messages tied to an older revision. History records provider acceptance, failure or uncertainty; final delivery is checked in Resend. No actual email is sent from the read-only booking preview or scheduled Squeegee tests. Preview HTML uses a sandbox, sample data and a policy blocking remote content. Variables are escaped and intended for visible text; {{bins}} expands to a formatted list. Customer templates describe requested dates, not independently verified appointments. No live booking or worker sending is unlocked by this change.

### Guided business setup

The Overview provides a five-step setup checklist derived from saved connection status, mapped services, a valid manual or current backup rota, a successful read-only form test for the current configuration, and a saved HTTPS website origin. A compact navigation strip guides owners through the existing tabs, with optional layout, appearance and email settings. A preview result is session-only, does not retain customer details, and is invalidated by changed saved booking settings or credentials (website allow-list changes alone do not require a retest). A successful plan does not verify all areas or actual Squeegee appointments, and a saved website origin does not prove the embed code was installed. No checklist state affects the server-side production authorization. The owner activation and disable controls now appear in Overview, while advanced controlled tests and booking history remain in Testing. No database migration, pricing change or relaxation of public booking gates is included.

Backup reader compatibility: read-only browser File mounting reduces compressed archive memory copies. The unpacked limit is 500 MB, aligned with the existing NI Bin Guy reader. Archive signature, decoder startup, listing, unpacked size, freshness, extraction and record-analysis errors have distinct privacy-safe diagnostic codes. A real user backup still requires verification; this change does not establish that any specific archive is supported.

### Backup round-reference reconciliation

The importer retains active recurring job identities when the backup omits a round ID. When needed, it reads an owner-authorized, bounded customer-page projection containing only customer/job/group IDs from Squeegee, then reconciles exact IDs locally. No backup IDs or addresses are sent to the endpoint. Contradictory IDs are held; incomplete scans never supply fallback assignments. A standalone occurrence UUID is supported where its recurring job/customer identity and due date are present. Review shows separate diagnostic counts. Proposals require owner approval and are not verified live appointments.
