# Simulation: refusals of the member-service

Somebody names a department, a provider, a place, a person, a family or a status the club does not have. The real CLI, the
real connector and a real member-service on an empty PostgreSQL database; everything else is played (`played.py`), in the
form of its code. All clubs and persons are invented (`world.py`), no order can leave this machine. What every simulation
shares is in `../common`.

`erwartung.json` holds the rules and the reason expected for each order. Every refusal is compared with a checksum of all
tables, and the same orders with entries of the own club must work.

1. An environment file, named by `SIM_REFUSALS`:

   ```json
   {"work": "<empty folder outside the repository>", "python": "<python of a member-service venv>", "bun": "<bun>",
    "member": "<clone of member-service>", "database": "postgresql://test:test@127.0.0.1:<port>", "browsers": "<ms-playwright>", "port": 47900}
   ```

   The database server is a throw-away one; the run drops and creates `refusals_sim` there. Four ports from `port` on are used.

2. `python driver.py <run folder>`; `--keep` leaves the services running.
3. In a folder laid out by the skill produkt-simulation: `python ../common/report.py . <run folder>` fills the head of `bericht.md`.
