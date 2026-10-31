"""Conservative user-visible summaries for successful tool results."""

from __future__ import annotations

import re
from typing import Any

_REMINDER_ID = re.compile(r"^rem_[A-Za-z0-9_-]{6,128}$")
_REMINDER_STATUSES = frozenset({"scheduled", "sending", "sent", "cancelled", "failed"})


def safe_tool_result_fields(tool_name: str, result: Any) -> tuple[tuple[str, str], ...]:
    """Return allowlisted display fields; unknown or malformed results stay private."""
    if tool_name not in {"create_reminder", "cancel_reminder"} or not isinstance(result, dict):
        return ()
    details = result.get("details")
    if not isinstance(details, dict):
        return ()
    reminder_id = details.get("id")
    if not isinstance(reminder_id, str) or not _REMINDER_ID.fullmatch(reminder_id):
        return ()
    fields = [("ID", reminder_id)]
    if tool_name == "cancel_reminder":
        status = details.get("status")
        if isinstance(status, str) and status in _REMINDER_STATUSES:
            fields.append(("Statut", status))
    return tuple(fields)
