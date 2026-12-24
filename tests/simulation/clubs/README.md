# Simulation: clubs and teams in a tournament, by CLI

Driver for the simulation step 2026-12-20-5/SIM4 (contract `turnier-vereine` v1 with v1.1). Every order is one process of
the real CLI. It asks the real connector, that asks the real tournament-, member- and notify-service. Everything around
them (sign-in, gateway, roles, clubs, mail, push) is played by SIM1 of the tournament-service, `tests/simulation/clubs`
there, exported from the commit `sim1` in `erwartung.json`. Every club, person and key is invented; nothing leaves the
machine: `redirect.ts` turns the fixed addresses of CLI and connector to localhost and refuses every other one.

```
set SIM_CLUBS=<environment file>
python driver.py <commit of the CLI> <empty run folder> [--scenes way,adults,...] [--keep] [--code <changed copy>]
python faults.py <commit of the CLI> <empty folder> --base <run folder of a clean run> [--only <name>,...]
```

Exit code of `driver.py`: 0 no deviation, 1 deviations, **2 invalid** (the machine ran out of ports, the run says nothing).
One run at a time per work folder.

## Environment file

As in the README of SIM1, without `web` and `node_modules`, and with:

| Field | Meaning |
|---|---|
| `first_port` | the run uses this port and the 19 after it; not the ports of SIM1 |
| `cli` | `{"repository": <git folder of comvenio-cli>}` |
| `bun` | the program `bun` |
| `container` | command of `produkt-container`; it starts Redis, which ends by itself |

Python: the one SIM1 uses for its driver.

## What a step compares

- **Preview against effect** (`Cli.order`): a preview writes nothing (checksum of every table of three databases) and sends
  nothing. Its sentences are read back into claims (`told.py`); a sentence nobody knows is a deviation. The claims are
  compared with the contract, and after the confirmation with the databases, notices, mails and pushes: who got something
  and was not named, who was named and got nothing.
- **Output against service** (`Cli.read`, `Cli.same`): every value shown is the value the service answers at that place;
  what the output leaves out has to be named.
- **Refusals** (`Cli.refused`): code, the German reason, nothing written, nothing sent, never "a part was written".

| File | |
|---|---|
| `ground.py`, `identity.py`, `played.py`, `redirect.ts` | the ground: SIM1, connector and CLI on top, invented sign-in, faults on the way |
| `way.py` | WEG: a youth tournament from creating to deleting |
| `leaving.py` | AUSL: clubs that go while their teams are in |
| `adults.py` | ERW: public rosters |
| `open_call.py` | AUS: the public call |
| `again.py` | EIN: invitations that reach nobody |
| `refusals.py` | NEIN: what must not go |
| `unclear.py` | UNKL: answers that get lost |
| `switch.py` | PROD: a connector with the environment `production`, a member-service without the age class |
| `leaks.py` | GEH, NET: every output and log of the run searched for keys, links and names |
| `faults.py` | faults built into a copy of the CLI one at a time; the driver has to report each |
| `report.py`, `kopf.json` | the head of the report |

## A run that counts

`erwartung.json` lists the checks; `stichtag` is the day of the run in UTC. Set it and commit before the run, else the
coverage is incomplete. Everything here has to be committed, the head of the report names that commit.

```
python simulation.py anlegen turnier-vereine --commit "comvenio-cli @ <commit>"
python driver.py <commit> <the folder it printed>
python report.py <folder>
python simulation.py bericht <folder>
python simulation.py pruefen <folder>
```
