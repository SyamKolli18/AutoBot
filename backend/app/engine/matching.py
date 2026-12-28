"""Keyword matching for English, Telugu, emoji and mixed text."""
from __future__ import annotations

import re
import unicodedata

_INVISIBLE = dict.fromkeys(map(ord, "\u200b\u200c\u200d\u2060\ufeff\ufe0e\ufe0f"))


def normalize(text: str) -> str:
    """NFKC, case-folded, without zero-width characters or emoji variation selectors, single-spaced."""
    text = unicodedata.normalize("NFKC", text or "").translate(_INVISIBLE).casefold()
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", text)).strip()


def _is_word_char(ch: str) -> bool:
    # Marks (M*) are included so Telugu vowel signs stay part of their word. Python's \w leaves them out.
    return ch == "_" or unicodedata.category(ch)[0] in "LMN"


def _whole_word(text: str, keyword: str) -> bool:
    start = 0
    while (i := text.find(keyword, start)) >= 0:
        end = i + len(keyword)
        left = i == 0 or not (_is_word_char(text[i - 1]) and _is_word_char(keyword[0]))
        right = end == len(text) or not (_is_word_char(text[end]) and _is_word_char(keyword[-1]))
        if left and right:
            return True
        start = i + 1
    return False


def match_one(text: str, keyword: str, mode: str) -> bool:
    k = normalize(keyword)
    if not k:
        return False
    if mode == "exact":
        return text == k
    if mode == "contains":
        return k in text
    if mode == "starts_with":
        return text.startswith(k)
    return _whole_word(text, k)


def match_keywords(text: str, keywords: list[str], mode: str, excluded: list[str] | None = None) -> str | None:
    """Returns the keyword that matched, '*' for an any-text trigger, or None."""
    t = normalize(text)
    if any(match_one(t, x, "whole_word") for x in excluded or []):
        return None
    if mode == "any":
        return "*"
    return next((k for k in keywords if match_one(t, k, mode)), None)
