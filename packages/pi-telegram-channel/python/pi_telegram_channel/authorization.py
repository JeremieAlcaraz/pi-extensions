"""Authorization policy and pairing for Telegram-originated events."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from typing import Iterable

from .routing import RoutingPolicy, route_message


@dataclass(frozen=True, slots=True)
class AuthorizationDecision:
    allowed: bool
    reason: str
    audit_code: str


class PairingManager:
    """One-time pairing codes without storing the code in plaintext."""

    def __init__(self, *, code: str | None = None):
        self._salt = secrets.token_bytes(16)
        self._digest = self._hash(code) if code else None
        self._used = False

    def verify(self, candidate: str) -> bool:
        if self._used or self._digest is None:
            return False
        valid = hmac.compare_digest(self._digest, self._hash(candidate))
        if valid:
            self._used = True
        return valid

    @property
    def paired(self) -> bool:
        return self._used

    def _hash(self, value: str | None) -> bytes:
        if value is None:
            return b""
        return hashlib.sha256(self._salt + value.strip().encode()).digest()


class AuthorizationPolicy:
    def __init__(self, routing: RoutingPolicy, *, pairing: PairingManager | None = None):
        self.routing = routing
        self.pairing = pairing
        self._paired_users: set[str] = set()

    def authorize_message(
        self,
        *,
        chat_id: str,
        user_id: str,
        chat_type: str | None,
        text: str | None,
        thread_id: str | None = None,
        bot_user_id: str | None = None,
        bot_username: str | None = None,
        entities: Iterable[dict[str, object]] | None = None,
    ) -> AuthorizationDecision:
        if bot_user_id is not None and str(user_id) == str(bot_user_id):
            return AuthorizationDecision(False, "own_message", "AUTH-OWN-MESSAGE")
        if str(user_id) in self._paired_users:
            return AuthorizationDecision(True, "paired_user", "AUTH-PAIRED")
        decision = route_message(
            chat_id=chat_id, user_id=user_id, chat_type=chat_type, text=text,
            thread_id=thread_id, bot_username=bot_username, entities=entities,
            policy=self.routing,
        )
        if decision.accepted:
            return AuthorizationDecision(True, decision.reason, "AUTH-ALLOW")
        return AuthorizationDecision(False, decision.reason, "AUTH-DENY")

    def pair_user(self, user_id: str, candidate_code: str) -> AuthorizationDecision:
        if self.pairing is None:
            return AuthorizationDecision(False, "pairing_disabled", "PAIR-DISABLED")
        if self.pairing.verify(candidate_code):
            self._paired_users.add(str(user_id))
            return AuthorizationDecision(True, "paired", "PAIR-ACCEPT")
        return AuthorizationDecision(False, "invalid_or_used_code", "PAIR-DENY")

    def is_paired(self, user_id: str) -> bool:
        return str(user_id) in self._paired_users
