# Simulation: a member list goes in as rows

Vera of an invented club checks a list and imports it: somebody new, two members the club has, somebody who may be there
already, a row without a name, and a member of another club. The real CLI, the real connector and a real member-service on
an empty PostgreSQL database; everything else is played (`played.py`), in the form of its code. All clubs and persons are
invented (`world.py`), no order can leave this machine. What every simulation shares is in `../common`.

`erwartung.json` holds the rules and what they give for these rows, written by hand from the contract member-import v1.1.
What the import stores is read from the tables; what must store nothing is compared with a checksum of all tables.

1. An environment file, named by `SIM_MEMBER_IMPORT`:

   ```json
   {"work": "<empty folder outside the repository>", "python": "<python of a member-service venv>", "bun": "<bun>",
    "member": "<clone of member-service>", "database": "postgresql://test:test@127.0.0.1:<port>", "browsers": "<ms-playwright>", "port": 47900}
   ```

   The database server is a throw-away one; the run drops and creates `member_import_sim` there. Four ports from `port` on are used.

2. `python driver.py <run folder>`; `--keep` leaves the services running.
3. In a folder laid out by the skill produkt-simulation: `python ../common/report.py . <run folder>` fills the head of `bericht.md`.
