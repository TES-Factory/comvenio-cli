"""Sign-in of the invented persons: one machine grant each. Made up from the names, no value of any environment."""
from __future__ import annotations

import base64
import hashlib

SCOPES = ("club.read", "club.write", "event.read", "event.write", "member.read.basic", "member.write", "role.read.self", "team.read", "team.write")


def _made_up(what: str, person: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(f"sim4-{what}-{person}".encode()).digest()).decode().rstrip("=")


def client(person: str) -> str:
    return f"cvg_client_sim4_{person}"


def secret(person: str) -> str:
    return "cvgs_" + _made_up("secret", person)


def grant_token(person: str) -> str:
    """What the played auth-service hands out for the grant; the connector asks it whom the token names."""
    return "cva_" + _made_up("token", person)


def person_of(token: str, persons) -> str | None:
    return next((p for p in persons if grant_token(p) == token), None)
