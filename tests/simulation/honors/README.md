# Simulation: actions for honors

Plays `cai.member.22` to `cai.member.47` as persons use them: the real CLI, the real connector and a real member-service on
an empty PostgreSQL database. Sign-in, gateway and the other services are played (`played.py`), in the form of their code.
All clubs and persons are invented (`world.py`); no order can leave this machine (`../common/redirect.ts`, `../common/serve.py`).
What every simulation shares is in `../common`.

`erwartung.json` holds the rules and the expected values, worked out from the member-service before the run. `scenes.py`
compares every answer with the database, with the messages, posts and files that arrived, and every refusal with a
checksum of all tables.

1. An environment file, named by `SIM_HONORS`:

   ```json
   {"work": "<empty folder outside the repository>", "python": "<python of a member-service venv>", "bun": "<bun>",
    "member": "<clone of member-service>", "database": "postgresql://test:test@127.0.0.1:<port>", "browsers": "<ms-playwright>", "port": 47600}
   ```

   The database server is a throw-away one; the run drops and creates `honors_sim` there. Five ports from `port` on are used.

2. `python driver.py <run folder>`; `--scenes chains,rules` plays a part, `--keep` leaves the services running.
3. In a folder laid out by the skill produkt-simulation: `python ../common/report.py . <run folder>` fills the head of `bericht.md`.
