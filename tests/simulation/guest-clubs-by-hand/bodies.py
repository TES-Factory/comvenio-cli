"""Every body the CLI sent, against the schema of the event-service that takes it. Run in a checkout of the event-service.

stdin: [{"method", "path", "body"}, …]; stdout per body: the schema, the keys it does not know, its refusal, and the keys
whose value the schema reads as something else. A schema without `extra=forbid` drops an unknown key in silence, so the
unknown keys are named here."""
import json
import os
import sys

sys.path.insert(0, os.getcwd())

from pydantic import ValidationError  # noqa: E402

from app.schemas.event_festival import GuestClubCreate, GuestClubUpdate  # noqa: E402
from app.schemas.event_festival_catering import OwnGroupsSet, TableConfirm  # noqa: E402


def schema_of(method, path):
    if path.endswith("/guest-clubs"):
        return GuestClubCreate
    if path.endswith("/own-groups"):
        return OwnGroupsSet
    if path.endswith("/table-suggestion/confirm"):
        return TableConfirm
    return GuestClubUpdate if method == "PATCH" and "/guest-clubs/" in path else None


def unknown(model, body, at=""):
    out = [f"{at}{key}" for key in body if key not in model.model_fields]
    for i, group in enumerate(body.get("groups") or []):
        out += [f"{at}groups[{i}].{key}" for key in group if key not in model.model_fields["groups"].annotation.__args__[0].model_fields]
    return out


verdicts = []
for item in json.load(sys.stdin):
    model = schema_of(item["method"], item["path"])
    if model is None:
        verdicts.append({"schema": None, "unknown": [], "refused": None, "unset": []})
        continue
    try:
        read, refused = model.model_validate(item["body"]), None
    except ValidationError as error:
        read, refused = None, "; ".join(str(e["msg"]) for e in error.errors())
    unset = [] if read is None else sorted(set(item["body"]) - read.model_fields_set)
    verdicts.append({"schema": model.__name__, "unknown": unknown(model, item["body"]), "refused": refused, "unset": unset})
json.dump(verdicts, sys.stdout)
