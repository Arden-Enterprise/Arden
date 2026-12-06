"""Recover a literal source span without fuzzy wording or cross-source lookup."""

import re

_TYPOGRAPHIC_TO_ASCII = str.maketrans({
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2013": "-",
    "\u2014": "-",
})


def _collapse_whitespace_with_offsets(source: str) -> tuple[str, list[int]]:
    characters: list[str] = []
    offsets: list[int] = []
    for word in re.finditer(r"\S+", source):
        if characters:
            characters.append(" ")
            offsets.append(word.start() - 1)
        characters.extend(word.group())
        offsets.extend(range(word.start(), word.end()))
    return "".join(characters), offsets


def recover_source_quote(quote: str, source: str) -> str:
    """Prefer a unique exact span; otherwise align whitespace only, uniquely.

    Offsets refer to original Python codepoints, including Unicode and PDF layout
    spacing. The returned value is always sliced from this exact source. Never
    normalize the canonical text, alter punctuation/case, or join disjoint spans.
    """
    needle = " ".join(quote.split())
    if not needle:
        raise ValueError("citation is not a unique exact source quotation")

    literal = source.find(quote)
    if literal >= 0:
        if source.find(quote, literal + 1) >= 0:
            raise ValueError("citation is not a unique exact source quotation")
        return source[literal : literal + len(quote)]

    normalized, offsets = _collapse_whitespace_with_offsets(source)
    start = normalized.find(needle)
    if start < 0 or normalized.find(needle, start + 1) >= 0:
        raise ValueError("citation is not a unique exact source quotation")
    # needle is stripped, so neither endpoint can be a collapsed separator.
    return source[offsets[start] : offsets[start + len(needle) - 1] + 1]


def _first_matching_slice(
    haystack: str,
    needle: str,
    source: str,
    offsets: list[int],
    max_length: int | None,
) -> str | None:
    search_from = 0
    while True:
        start = haystack.find(needle, search_from)
        if start < 0:
            return None
        candidate = source[offsets[start] : offsets[start + len(needle) - 1] + 1]
        if max_length is None or len(candidate) <= max_length:
            return candidate
        search_from = start + 1


def recover_verbatim_quote(
    quote: str, source: str, *, max_length: int | None = None
) -> str:
    """Recover a literal span from this source for citation verification.

    Prefers an exact substring match, then aligns PDF/layout whitespace, and
    finally maps 1-to-1 typographic quotes/dashes to locate the original span.
    Repeated phrases are permitted, and the returned string is always an
    unmodified slice of ``source`` within ``max_length`` codepoints.
    """
    needle = " ".join(quote.split())
    if not needle:
        raise ValueError("citation is not a literal source quotation")

    if quote in source and (max_length is None or len(quote) <= max_length):
        return quote

    normalized, offsets = _collapse_whitespace_with_offsets(source)
    matched = _first_matching_slice(normalized, needle, source, offsets, max_length)
    if matched is not None:
        return matched

    ascii_haystack = normalized.translate(_TYPOGRAPHIC_TO_ASCII)
    ascii_needle = needle.translate(_TYPOGRAPHIC_TO_ASCII)
    if ascii_haystack != normalized or ascii_needle != needle:
        matched = _first_matching_slice(
            ascii_haystack, ascii_needle, source, offsets, max_length
        )
        if matched is not None:
            return matched

    raise ValueError("citation is not a literal source quotation")
