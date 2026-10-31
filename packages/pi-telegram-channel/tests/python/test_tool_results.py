from __future__ import annotations

from pi_telegram_channel.tool_results import safe_tool_result_fields


def result(details):
    return {
        "content": [{"type": "text", "text": "private model-facing output"}],
        "details": details,
    }


def test_create_reminder_exposes_only_the_stable_identifier():
    fields = safe_tool_result_fields("create_reminder", result({
        "id": "rem_5baa0e665f6976f5832a46a2",
        "status": "scheduled",
        "text": "private reminder text",
        "last_error": "private error",
    }))
    assert fields == (("ID", "rem_5baa0e665f6976f5832a46a2"),)


def test_cancel_reminder_exposes_identifier_and_allowlisted_status():
    fields = safe_tool_result_fields("cancel_reminder", result({
        "id": "rem_5baa0e665f6976f5832a46a2",
        "status": "cancelled",
    }))
    assert fields == (
        ("ID", "rem_5baa0e665f6976f5832a46a2"),
        ("Statut", "cancelled"),
    )


def test_unknown_sensitive_and_malformed_results_stay_private():
    sensitive = result({"id": "rem_5baa0e665f6976f5832a46a2", "token": "secret"})
    assert safe_tool_result_fields("bash", sensitive) == ()
    assert safe_tool_result_fields("gmail_get", sensitive) == ()
    assert safe_tool_result_fields("calendar_events", sensitive) == ()
    assert safe_tool_result_fields("unknown_tool", sensitive) == ()
    assert safe_tool_result_fields("create_reminder", "not-an-object") == ()
    assert safe_tool_result_fields("create_reminder", {"details": []}) == ()


def test_invalid_oversized_or_markup_identifiers_are_rejected():
    assert safe_tool_result_fields("create_reminder", result({"id": "<b>secret</b>"})) == ()
    assert safe_tool_result_fields("create_reminder", result({"id": "rem_" + "a" * 129})) == ()
    assert safe_tool_result_fields("create_reminder", result({"id": "rem_short1"})) != ()


def test_unrecognized_cancel_status_is_suppressed_without_hiding_the_id():
    fields = safe_tool_result_fields("cancel_reminder", result({
        "id": "rem_5baa0e665f6976f5832a46a2",
        "status": "<script>alert(1)</script>",
    }))
    assert fields == (("ID", "rem_5baa0e665f6976f5832a46a2"),)
