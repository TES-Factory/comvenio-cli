# Simulation: groups, positions, departments, evaluations and duplicates

Plays `cai.member.48` to `cai.member.76`, `cai.club.35` and `cai.club.48` as persons use them: the real CLI, the real
connector, a real member-service and a real club-service on an empty PostgreSQL database. Sign-in, gateway and the other services are played (`played.py`), in the form of their code;
the played role-service keeps who holds which role, so every step also compares the roles. All clubs and persons are
invented (`world.py`); no order can leave this machine (`../common/redirect.ts`, `../common/serve.py`). What every
simulation shares is in `../common`.

`erwartung.json` holds the rules and the expected values, worked out from the services before the run; ages, birthdays and
statistics belong to the day it names. `scenes.py` compares every answer with the database, the roles, and the posts and
chronicle entries that arrived, and every refusal with a checksum of all tables.

1. An environment file, named by `SIM_GROUPS`:

   ```json
   {"work": "<empty folder outside the repository>", "python": "<python of a member-service venv>", "bun": "<bun>",
    "member": "<clone of member-service>", "club": "<clone of club-service>", "club_python": "<python of a club-service venv>", "database": "postgresql://test:test@127.0.0.1:<port>", "browsers": "<ms-playwright>", "port": 47700}
   ```

   The database server is a throw-away one; the run drops and creates `groups_sim` there. Five ports from `port` on are used.

2. `python driver.py <run folder>`; `--scenes evaluations,groups` plays a part, `--keep` leaves the services running. Later
   scenes build on earlier ones; `evaluations`, `last_admin` and `groups,lists` stand on their own.
3. In a folder laid out by the skill produkt-simulation: `python ../common/report.py . <run folder>` fills the head of `bericht.md`.
