from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from pi_telegram_channel.media import MediaError, MediaGroupBatcher, MediaLimits, attachment_from_telegram, download_attachment, split_media_groups
from pi_telegram_channel.models import Attachment, AttachmentKind
from pi_telegram_channel.transport import TelegramTransportError, UrllibTelegramApi


def test_attachment_from_telegram_preserves_media_metadata():
    attachment = attachment_from_telegram(AttachmentKind.DOCUMENT, {"file_id": 42, "file_name": "notes.txt", "file_size": 12})
    assert attachment.file_id == "42"
    assert attachment.mime_type == "text/plain"
    assert attachment.size_bytes == 12


def test_media_limits_reject_oversized_and_wrong_mime():
    with pytest.raises(MediaError):
        MediaLimits(max_bytes=10).validate(Attachment(AttachmentKind.DOCUMENT, size_bytes=11))
    with pytest.raises(MediaError):
        MediaLimits(allowed_mime_types=frozenset({"image/png"})).validate(Attachment(AttachmentKind.DOCUMENT, mime_type="text/plain"))


@pytest.mark.asyncio
async def test_download_attachment_uses_file_id_and_destination(tmp_path: Path):
    calls = []

    async def downloader(file_id: str, destination: Path):
        calls.append((file_id, destination))
        destination.write_bytes(b"data")

    destination = await download_attachment(Attachment(AttachmentKind.DOCUMENT, file_id="f1"), tmp_path / "media" / "a.bin", downloader)
    assert destination.read_bytes() == b"data"
    assert calls[0][0] == "f1"


@pytest.mark.asyncio
async def test_download_attachment_requires_file_id(tmp_path: Path):
    async def downloader(_file_id, _destination):
        raise AssertionError("must not be called")

    with pytest.raises(MediaError, match="file_id"):
        await download_attachment(Attachment(AttachmentKind.DOCUMENT), tmp_path / "x", downloader)


def test_split_media_groups_respects_telegram_album_limit():
    attachments = [Attachment(AttachmentKind.PHOTO, file_id=str(i)) for i in range(11)]
    groups = split_media_groups(attachments, max_items=10)
    assert [len(group) for group in groups] == [10, 1]


@pytest.mark.asyncio
async def test_location_delivery_uses_send_location():
    api = UrllibTelegramApi("test-token")
    calls = []

    async def fake_call(method, payload=None):
        calls.append((method, payload))
        return {"ok": True, "result": True}

    api.call = fake_call
    await api.send_media("1", Attachment(AttachmentKind.LOCATION, metadata={"latitude": 1.2, "longitude": 3.4}))
    assert calls == [("sendLocation", {"chat_id": "1", "latitude": 1.2, "longitude": 3.4})]

    with pytest.raises(TelegramTransportError, match="latitude"):
        await api.send_media("1", Attachment(AttachmentKind.LOCATION))


@pytest.mark.asyncio
async def test_media_group_batcher_collects_and_flushes():
    results = []
    batcher = MediaGroupBatcher(flush_delay=0.001)

    async def callback(group_id, attachments):
        results.append((group_id, attachments))

    batcher.add("album", Attachment(AttachmentKind.PHOTO, file_id="1"), callback)
    batcher.add("album", Attachment(AttachmentKind.PHOTO, file_id="2"), callback)
    await asyncio.sleep(0.01)
    await batcher.close()
    assert results[0][0] == "album"
    assert [item.file_id for item in results[0][1]] == ["1", "2"]
