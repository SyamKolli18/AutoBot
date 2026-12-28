from __future__ import annotations

from typing import Literal

Kind = Literal[
    "auth",  # token expired or revoked
    "permission",  # missing permission or access level
    "rate_limited",
    "restricted",  # Meta restricted the account or app
    "window",  # outside the messaging window
    "consent",  # user has not messaged yet, or blocked the account
    "unsupported",  # request shape rejected (for example a template in a private reply)
    "not_found",
    "transient",  # definitely not processed, safe to retry
    "ambiguous",  # may have been processed, never resend automatically
]

FRIENDLY = {
    "auth": "The Instagram access token is no longer valid. Reconnect the account.",
    "permission": "Instagram refused the request because a permission or access level is missing.",
    "rate_limited": "Instagram's rate limit was reached. VictorFlow will wait and try again.",
    "restricted": "Meta has restricted this account or app.",
    "window": "The 24-hour messaging window is closed. The person must message you first.",
    "consent": "Instagram needs the person to message you before their profile can be read.",
    "unsupported": "Instagram rejected the format of this request.",
    "not_found": "Instagram could not find this item. It may have been deleted.",
    "transient": "Instagram is temporarily unavailable.",
    "ambiguous": "The connection dropped before Instagram confirmed the message. It may or may not have been sent.",
}


class ProviderError(Exception):
    def __init__(self, kind: Kind, detail: str = "", code: str | None = None, retry_after: int | None = None):
        self.kind: Kind = kind
        self.detail = detail
        self.code = code or kind
        self.retry_after = retry_after
        super().__init__(f"{FRIENDLY[kind]}{f' ({detail})' if detail else ''}")


def classify(status: int, body: dict, retry_after: int | None, is_write: bool) -> ProviderError:
    """Map a Meta error response to a VictorFlow error kind."""
    err = body.get("error") if isinstance(body.get("error"), dict) else {}
    code = err.get("code", body.get("code"))
    sub = err.get("error_subcode")
    text = str(err.get("message") or body.get("error_message") or f"HTTP {status}")[:300]
    label = f"{code}/{sub}" if sub else str(code or status)
    low = text.lower()

    def make(kind: Kind) -> ProviderError:
        return ProviderError(kind, text, label, retry_after)

    if status == 429 or code in (4, 17, 32, 613) or (isinstance(code, int) and 80000 <= code <= 80014):
        return make("rate_limited")
    if code in (190, 102) or status == 401:
        return make("auth")
    if code == 368:
        return make("restricted")
    if "outside of allowed window" in low or "outside the allowed window" in low or sub in (2534022, 2018278):
        return make("window")
    if "user consent is required" in low or code in (230, 551):
        return make("consent")
    if code in (10, 3) or (isinstance(code, int) and 200 <= code <= 299):
        return make("permission")
    if "does not exist" in low or status == 404 or sub == 33:
        return make("not_found")
    if status >= 500 or code in (1, 2):
        # A structured Meta error means the request was refused. A bare 5xx on a write proves nothing.
        return make("transient" if err or not is_write else "ambiguous")
    return make("unsupported")
