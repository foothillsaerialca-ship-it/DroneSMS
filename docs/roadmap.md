# DroneSMS roadmap

Prepared: 2026-12-08

This roadmap compares the implemented application with the planning documents in `docs/`
and with external UAS Safety Management System references. The application and the
ordered migrations remain the source of truth for implemented behavior; this file records
what to build next and why.

## Sources reviewed

| Source | What it contributes |
| --- | --- |
| Compliance 1 UAS Safety Management System v1.0 (2019), filed as an attachment in FAA docket FAA-2024-0292 | A small operator's written SMS manual: policy, 5M system description, severity × likelihood matrix, residual risk, annual internal audits, root-cause investigation, recurrent training, experience-tiered wind limits (15 kt novice / 20 kt experienced), minimum PPE |
| Caltrans UAS Operations Handbook (October 2021) | Rules for Caltrans staff, contractors, and encroachment permittees: hazard analysis items, safety meeting, preflight inspection, minimum safety equipment, post-flight log within 3 days, incident report and investigation, FAA accident criteria, pilot suspension, $2M/$2M UAS insurance with additional-insured endorsement |
| Caltrans DRISI Research Notes, Task 3694 (November 2022) | Background on the Caltrans UAS SMS built with the UC Center of Excellence on UAS Safety |
| UC Center of Excellence on UAS Safety, Final Report CA26-4312 (August 2026) | Gap analysis of the Caltrans UAS SMS: relational data instead of spreadsheets, separate mission planning from preflight inspection, low-friction near-miss reporting with an anonymous option, Just Culture, reporter feedback, safety bulletins, corrective-action tracking, safety performance indicators, flight logs, tiered and platform-specific pilot qualification, waiver/COA management, Part 108 readiness |
| `DroneSMS Scope v3.docx`, `DroneSMS Lovable Prompt v2.pdf` | Original product scope: training log, Stripe billing, admin tools, agriculture and cleaning addenda, packet legal disclaimer, insurance-certificate expiry, compliance health score |
| `DroneSMS JHA Template.docx` | MIL-STD-882E adapted risk method, control order of precedence, and the rule that PPE and procedures alone are not sufficient controls for Catastrophic or Critical hazards |
| `DroneSMS_Developer_Brief_Smart_Site_Intelligence.docx` | Smart Site Intelligence; largely implemented |
| `Notes.txt` | Paywall, multi-company support for 1099 workers and subcontractors, local launch, competitors |

## Where DroneSMS is already ahead

- **Enforced workflow, not paper.** Ready to Operate blocks an operation until the JHA, independent Safety Manager review, RPIC acceptance, preflight, crew briefing, fitness for duty, and Part 107 checks are complete.
- **Relational, linked records.** The UC report found Caltrans hazard analyses linked to only 9.1% of reportable missions in Smartsheet. Every DroneSMS hazard analysis belongs to its job.
- **Planning separated from preflight.** The JHA and Smart Site brief cover planning; the preflight checklist covers the at-aircraft check, as the UC report recommends.
- **Part 107 reportability** with the 10-day deadline, Management of Change, per-operation Safety Assurance reviews, and a hazard-library learning loop.

## Decisions still open

1. **Risk scoring.** Scope v3, the JHA Template, and the C1 manual use severity × likelihood scoring; the application deliberately removed it (`legacy-risk-scoring-audit.md`). The Caltrans and UC documents emphasize structured data, trend analysis, and reporting culture instead. If scoring returns, use the MIL-STD-882E adapted method from the JHA Template, optional per organization, with initial and residual risk.
2. **Billing timing.** Before or after Phases 2–4.
3. **First market.** Cleaning or agriculture, which decides the priority of service-specific addenda.

## Decisions made

- **Caltrans contract work is not a target market** (2026-12-08). What its bids ask for is still useful to any client that wants qualifications with a proposal, so proposals can include bid qualification sections and the certificate of insurance (built 2026-12-08, see Phase 5).

## Phases

### Phase 1 — Reporting and learning loop (built 2026-12-08)

Built on branch `claude/laughing-sagan-ntod0s`; it ships when the migrations through `20261208040000` are applied. The post-incident checklist and corrective actions print in the job packet as of Phase 3.


- Quick safety report for near misses and hazards: mobile-friendly, two required prompts ("What happened?" and "What should we know?"), hazard category checkboxes, optional job link, optional anonymous submission.
- Reporter feedback: the reporter can see the status of their own reports, and the Safety Manager records an acknowledgment.
- Investigation and corrective actions: root cause and contributing factors; corrective actions with owner, due date, completion evidence, and verification. Sources: safety reports, safety events, and Safety Assurance reviews.
- Structured post-incident checklist on safety events: site secured, evidence preserved, photos taken, conditions recorded, notifications made.
- Quick wins: legal disclaimer on generated packets, Just Culture statement in the organization's safety policy language, a firmware/software or automation update change type in Management of Change, and minimum safety equipment in the preflight checklist.

### Phase 2 — People and flights (built 2026-12-08)

Built on branch `claude/laughing-sagan-ntod0s`; it ships when the migrations `20261209010000` and `20261209020000` are applied. Qualification checks are advisory for now; making them block Ready to Operate is a later decision.


- Flight log per job: pilot, aircraft, takeoff and landing times, anomalies; flight hours per pilot and per aircraft.
- Training log with assignment, completion, and administrator validation as separate history records.
- Red/yellow/green currency status and recurrent-training due dates.
- Pilot qualification tiers by aircraft class (small multirotor, heavy multirotor, VTOL, fixed-wing, tethered, dock-based) and tier-based operating limits such as wind.
- Crew training summary in the job packet.

### Phase 3 — Fleet and authorizations (built 2026-12-08)

Built locally after Phase 2; it ships when the migrations `20261210010000` and `20261210020000` are applied. Overdue maintenance remains a reminder, as decided after beta feedback; authorization problems block Ready to Operate only for jobs that link an authorization.


- Equipment status and registration history logs instead of overwritten fields.
- Maintenance intervals by flight hours or cycles.
- Waiver and COA register: number, conditions, approved pilots and aircraft, expiry; linked to jobs and checked by Ready to Operate.
- Insurance certificates: carrier, limits, expiry, and additional-insured endorsements per client.

### Phase 4 — Safety assurance analytics and program pillars (built 2026-12-08)

Built after Phase 3; it ships when the migrations `20261211010000` and `20261211020000` are applied. Objectives, the audit cadence, and the meeting schedule are reminders; none of them blocks Ready to Operate.


- Safety Objectives and safety performance indicators, such as events and near misses per 100 flight hours by aircraft and service type (the Scope v3 "compliance health score").
- Quarterly de-identified safety bulletin generated from closed reports and corrective actions.
- Internal audit program whose findings become corrective actions.
- Safety meetings and form-question uniformity review.

### Phase 5 — Go to market

- Stripe billing and plan gating (can move ahead of Phases 2–4; it has no dependency on them).
- Bid qualifications (built 2026-12-08): proposals can include pilot certificates and currency, training and qualifications, aircraft registration and maintenance, insurance with the uploaded certificate of insurance, waivers and authorizations, a safety program summary, and the 12-month safety record, with warnings on the proposal form for missing or expired records.
- Later: saved qualification presets per client type (for example "Public agency bid").

### Phase 6 — SMS manual and SOP library

- Versioned standard operating procedures with read-and-acknowledge.
- SMS manual export generated from organization data, once every section has real data behind it.

### Later

- Part 108 organizational roles (Operations Supervisor, Flight Coordinator) and document control.
- Expanded preflight planning for autonomy-dependent, dock-based, and tethered platforms.
- Agriculture addendum details, template editor, announcements, multi-company accounts, native app, LAANC provider integrations.
- Optional risk scoring, if decided.
