"""Sign-in of the invented persons, as after `comvenio login`. Made up from the names, no value of any environment."""
from __future__ import annotations

import base64
import hashlib

SCOPES = ("club.read", "member.read.basic", "member.read.details", "admin.write")


def made_up(what: str, person: str = "") -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(f"honors-{what}-{person}".encode()).digest()).decode().rstrip("=")


CLIENT = "https://apidev.comvenio.app/auth/oauth/clients/comvenio-cli"


def access_token(person: str) -> str:
    """The token of the sign-in; the connector asks the played auth-service whom it names."""
    return "cva_" + made_up("token", person)


def person_of(token: str, persons) -> str | None:
    return next((p for p in persons if access_token(p) == token), None)
