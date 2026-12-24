# Simulation: the tournament hub, by CLI

Driver for the simulation step 2026-12-15-turnier-hub-neu/SIM8: lines and earlier years of a series, plans and blocks of a
site, playing areas, registration, draw, play, live scores, the view with rankings and chronicle, rosters everybody may
read. It is `../clubs` (SIM4) with another ground and other scenes, and the README there holds here as well: the same
command line, the same environment file, the same way of a run that counts (`simulation.py anlegen turnier-hub-cli`).

```
set SIM_CLUBS=<environment file>
python driver.py <commit of the CLI> <empty run folder> [--scenes lines,venue,...] [--keep] [--code <changed copy>]
python faults.py <commit of the CLI> <empty folder> --base <run folder of a clean run> [--only <name>,...]
```

Beside the fields of `../clubs` the environment file needs `object`: `{"repository": <git folder of object-service>,
"python": <its Python>}`. The ports are the ones of `../clubs`; give this simulation a `first_port` and a `work` of its own.

## What a step compares

- **Preview against effect** (`Desk.order`): the preview changes no table of four databases. Its sentences are read back into
  claims (`hear.py`), a sentence nobody knows is a deviation, an id in it as well. The claims are what the contract says.
  After the confirmation exactly the named tables may be different, by exactly one write.
- **Output against service** (`Desk.shows`, `Desk.same`): every value shown is the value the service answers at that place;
  what the output leaves out has to be named.
- **Stored state against our own calculation** (`ought.py`): dates of a line, tables, rankings, chronicle and comparison come
  from the rules of the contracts and a book of every game the scene ordered (`stage.py`).
- **Refusals** (`Desk.never`): code, one whole German sentence without the code of the service, nothing written or sent.

| File | |
|---|---|
| `setting.py`, `base.py`, `gate.py` | `../clubs` with the object-service, more persons, rights and scopes per person |
| `desk.py`, `hear.py`, `ought.py`, `stage.py` | the CLI at the desk of a person, the reader of previews, our own calculation, whole editions by CLI |
| `lines.py` | LIN: lines of a series, the next date, earlier years |
| `venue.py` | PLAN: plan of a site, free times, blocks |
| `areas.py` | ORT: playing areas of an edition, by hand and out of the plan |
| `entering.py` | STA: registration, invitation links, check before the start, draw, round times, three sports |
| `copying.py` | STA: an edition made after another one, and the age class with its live scores |
| `playing.py` | SPIEL: results, dispute, writers, scoresheets, moves, live scores; every order twice or too late |
| `reporting.py` | SPIEL: players report the live score of their own match |
| `helping.py` | SPIEL: a helper at the areas with open and with hidden results, players taking over a table |
| `unsure.py` | SPIEL: the answer to a result is lost, or the order never arrived |
| `viewing.py`, `annals.py` | SICHT, RANG: what the view shows to whom, ticker, rankings, chronicle; hidden results, youth |
| `rosters.py` | GAST: clubs of the last edition, a roster everybody may read |
| `rights.py` | RECHT: every new order by somebody who must not give it |
| `promises.py`, `endings.py` | VOR: what a confirmation is worth; what cancelling, resetting and deleting take, counted |
| `closing.py` | GEH, NET: every output and log searched, and where everybody asked |
| `faults.py` | faults built into a copy of the CLI or of the tournament-service; the driver has to report each |
| `erwartung.json`, `kopf.json`, `report.py` | the list of checks and the head of the report |

The expected values never come from the code of the CLI or from an earlier run. When a run differs, the contract decides
whether the driver, the CLI or a service is wrong.
