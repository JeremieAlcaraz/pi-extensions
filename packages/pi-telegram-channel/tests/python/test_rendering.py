from __future__ import annotations

from pi_telegram_channel.rendering import StreamRenderer, markdown_to_html, plain_text, render_for_telegram, split_text


def test_markdown_to_html_escapes_and_renders_common_syntax():
    rendered = markdown_to_html("# Title\n\n**bold** and *italic* with `code`\n\n[docs](https://example.com)")
    assert "<b>Title</b>" in rendered
    assert "<b>bold</b>" in rendered
    assert "<i>italic</i>" in rendered
    assert "<code>code</code>" in rendered
    assert '<a href="https://example.com">docs</a>' in rendered
    assert "&lt;" not in rendered


def test_markdown_to_html_escapes_html_and_preserves_code_block():
    rendered = markdown_to_html("```python\nprint('<x>')\n```")
    assert "<pre>print('&lt;x&gt;')" in rendered
    assert "<x>" not in rendered


def test_plain_text_fallback_removes_markup():
    assert plain_text("**bold** and `code` [link](https://example.com)") == "bold and code link (https://example.com)"


def test_split_text_prefers_newlines_and_respects_limit():
    chunks = split_text("a" * 20 + "\n" + "b" * 20, limit=25)
    assert all(len(chunk) <= 25 for chunk in chunks)
    assert "\n" not in chunks[0]


def test_split_text_rejects_invalid_limit():
    try:
        split_text("hello", limit=0)
    except ValueError:
        pass
    else:
        raise AssertionError("expected ValueError")


def test_render_for_telegram_can_disable_rich_mode():
    assert render_for_telegram("**bold**", rich=False) == ("bold", None)
    assert render_for_telegram("**bold**", rich=True)[1] == "HTML"


def test_stream_renderer_emits_ordered_stable_chunks():
    renderer = StreamRenderer("stream-1", limit=10)
    first = renderer.append("1234567890abc")
    final = renderer.append("def", final=True)
    messages = first + final
    assert [item["sequence"] for item in messages] == [0, 1]
    assert messages[0]["text"] == "1234567890"
    assert messages[-1]["final"] is True
