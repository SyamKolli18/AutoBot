"""Validation for owner-supplied links. VictorFlow never fetches these URLs itself."""
from __future__ import annotations

import ipaddress
from urllib.parse import urlsplit


def url_problem(url: str) -> str | None:
    if not url:
        return "Enter a link."
    if len(url) > 2000 or any(ch.isspace() or ord(ch) < 32 for ch in url) or "\\" in url:
        return "The link contains characters that are not allowed."
    try:
        parts = urlsplit(url)
        host = parts.hostname
        _ = parts.port
    except ValueError:
        return "The link is not a valid URL."
    if parts.scheme != "https":
        return "Only https:// links are allowed."
    if not host or parts.username or parts.password:
        return "The link must have a normal website address without a username or password."
    try:
        ipaddress.ip_address(host)
        return "Links to IP addresses are not allowed."
    except ValueError:
        pass
    if "." not in host or host.endswith((".local", ".internal", ".localhost", ".lan", ".home.arpa")):
        return "The link must point to a public website."
    return None
