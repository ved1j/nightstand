# Nightstand

One care log for families taking turns caring for someone in cancer treatment at home. No account, no server, no signal needed.

When two caregivers log on different phones, each can be right and the patient can still get the same drug twice. Nightstand merges the phones' logs and shows overlaps that neither phone could see alone, including when two products with different names share an ingredient.

**[Try the two-phone demo](https://ved1j.github.io/nightstand/demo.html)** or [open the app](https://ved1j.github.io/nightstand/).

## Built for winter

- **Cold and flu season.** Many cold and flu products contain acetaminophen. Nightstand compares doses by ingredient, so a nighttime cold medicine and a Tylenol are recognized as the same drug.
- **Cold sensitivity.** Some chemo, such as oxaliplatin, makes cold painful. If the care team said to avoid cold, every caregiver sees what to avoid and which day it is.
- **Storms.** Count the doses in the house once. Every dose logged on any phone comes off the count, and Nightstand says what may run out before the roads clear. The checklist is shared too.
- **Flu contact.** One tap logs it and adds a question about antiviral medicine to the call script.
- **No signal needed.** Phones pass the log by QR code.

## Run it

```bash
python3 -m http.server 8123
```

Open `http://localhost:8123/demo.html` for the two-phone demo, or `index.html` for the app. There is nothing to install or build. To use it on real phones, host the folder on any HTTPS static host, such as GitHub Pages.

```bash
sh tests/run.sh
```

## How it works

| File | What it does |
|---|---|
| `core.js` | The log, merging, and every safety rule. Pure functions, covered by tests. |
| `transfer.js` | Compresses and encrypts the log into a link (deflate, then AES-256-GCM). |
| `qr.js` | QR encoder written for this project. |
| `app.js` | The interface. |
| `demo.html`, `demo.js` | Two separate copies of the app side by side, with made-up data. |

**Merging.** The log is a grow-only set of events, a simple CRDT. Merging is a set union, so order does not matter and offline entries are never lost. Settings use last-writer-wins with a Lamport clock. Removing an entry is itself an event.

**Passing.** The encrypted log sits after the `#` in a link, which browsers do not send to the web host. A QR code holds the newest entries that fit; the link holds 14 days. A partial log is safe to merge.

**Overlaps.** Doses are compared by active ingredient. If someone was warned and logged a dose anyway, that pair is not flagged again, but a dose they never saw is.

**Totals.** If the care team gave a 24-hour limit for an ingredient, Nightstand adds up its milligrams across every product.

**Freshness.** Each passed log carries the time it was sent. Before a dose, Nightstand warns if another caregiver's log is more than an hour old, because it cannot count what it has not received.

**Visit summary.** Fevers, symptoms, doses, calls and saved questions for the past 3 to 30 days, ready to print.

**Fever.** The alert stays until a call is logged. A later normal reading does not clear it, because some medicines hide a fever.

## Limits

- The storm plan assumes the most doses the entered limits allow, so it may suggest a refill you do not need. It misses doses this phone has not received.
- The 5-day cold reminder follows MedlinePlus advice for oxaliplatin. A care team may say longer.
- It does not give medical advice, know correct doses, or decide that a dose is safe. It checks only the intervals and limits a family enters.
- Overlaps appear only after phones pass their logs. It cannot warn about a dose it has not received.
- It uses the longer of two products' intervals when they share an ingredient. It does not check drug interactions.
- Milligram totals are only as good as the amounts entered. Editing a medicine changes its past doses too, so add a new one when a prescription changes.
- Freshness assumes the whole log arrived. A QR code holds only the newest entries, so after a long gap use the link.
- Four rules are design choices, not published guidance: asking for a temperature if none was logged in the past hour, warning when a log is over an hour old, marking readings within 6 hours of a fever-lowering medicine, and keeping flu contact in the call script for 7 days.
- An invite contains the key. Anyone who gets it can read the log and later updates, and access cannot be revoked without starting a new log.
- The log is not encrypted on the phone itself. The screen lock protects it.
- Browsers can clear saved data. On iPhone, a home screen copy keeps a separate log from Safari, so use one or the other.
- No clinician has reviewed it, and it has not been tested with families.

## Sources

- [CDC: Watch Out for Fever](https://www.cdc.gov/cancer-preventing-infections/patients/fever.html): call at 100.4 °F (38 °C) or higher; tell ER check-in about chemotherapy.
- [NCI: Infection and Neutropenia](https://www.cancer.gov/about-cancer/treatment/side-effects/infection): signs of infection; aspirin, acetaminophen and ibuprofen may hide a problem. This page says 100.5 °F; Nightstand uses the CDC number.
- [MedlinePlus: Oxaliplatin](https://medlineplus.gov/druginfo/meds/a607035.html): avoid cold food, drinks, objects and air for five days after each dose; cover the mouth and nose outside.
- [FDA: Don't Overuse Acetaminophen](https://www.fda.gov/consumers/consumer-updates/dont-overuse-acetaminophen): it is in more than 600 medicines; do not take two over-the-counter products that contain it.
- [CDC: Flu and Cancer](https://www.cdc.gov/flu/highrisk/cancer.htm): higher risk of serious flu; when to ask about antivirals.
- [Ready.gov: Winter Weather](https://www.ready.gov/winter-weather) and [Power Outages](https://www.ready.gov/power-outages): supplies, medicines, backup power, generators.
- [Poison Control](https://www.poison.org/): 1-800-222-1222.
