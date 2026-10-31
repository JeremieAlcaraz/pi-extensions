from __future__ import annotations

import pytest

from pi_telegram_channel.models import AttachmentKind, CallbackEvent, ChannelEvent
from pi_telegram_channel.normalization import UnsupportedUpdate, normalize_update


def message_update(**message):
    return {"update_id": 42, "message": {"message_id": 9, "chat": {"id": -100, "type": "supergroup"}, "from": {"id": 7, "username": "jeremie"}, **message}}


def test_normalizes_text_reply_thread_and_mention():
    result = normalize_update(message_update(
        text="@bot inspect this",
        message_thread_id=12,
        entities=[{"type": "mention", "offset": 0, "length": 4}],
        reply_to_message={"message_id": 8, "text": "previous", "from": {"id": 6}, "message_thread_id": 12},
    ))
    assert isinstance(result.event, ChannelEvent)
    assert result.event.chat_id == "-100"
    assert result.event.user_id == "7"
    assert result.event.thread_id == "12"
    assert result.event.reply_to and result.event.reply_to.message_id == "8"
    assert result.event.metadata["mentioned_bot"] is True


def test_normalizes_media_location_and_caption():
    event = normalize_update(message_update(
        caption="photo",
        photo=[{"file_id": "small"}, {"file_id": "large", "file_size": 20}],
        document={"file_id": "doc", "file_name": "a.txt", "mime_type": "text/plain"},
        location={"latitude": 1.2, "longitude": 3.4},
    )).event
    assert isinstance(event, ChannelEvent)
    assert [item.kind for item in event.attachments] == [AttachmentKind.PHOTO, AttachmentKind.DOCUMENT, AttachmentKind.LOCATION]
    assert event.attachments[0].file_id == "large"


def test_normalizes_callback_and_rejects_unknown_update():
    event = normalize_update({"update_id": 44, "callback_query": {"id": "cb1", "data": "approve", "from": {"id": 2}, "message": {"message_id": 9, "chat": {"id": 1}}}}).event
    assert isinstance(event, CallbackEvent)
    with pytest.raises(UnsupportedUpdate):
        normalize_update({"update_id": 1, "my_chat_member": {}})
