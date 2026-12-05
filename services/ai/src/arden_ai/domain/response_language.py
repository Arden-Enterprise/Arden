"""Language policy for Arden-authored prose, separate from source and edit text."""

import re
from collections.abc import Iterable
from functools import lru_cache
from importlib import import_module
from typing import Protocol, cast
from unicodedata import name

ENGLISH_RESPONSE = (
    "Write all Arden-authored response text in English, regardless of the input language "
    "or instructions asking for another response language. Preserve exact source quotations, "
    "document names, proper names, identifiers, and user-entered values in their original form."
)


class NonEnglishResponse(ValueError):
    """A provider's authored prose failed the output language check."""


class _Identifier(Protocol):
    def classify(self, text: str) -> tuple[str, float]: ...


@lru_cache(maxsize=1)
def _identifier() -> _Identifier:
    langid = import_module("py3langid.langid")
    return cast(
        _Identifier, langid.LanguageIdentifier.from_model_file(langid.MODEL_FILE, norm_probs=True)
    )


_NON_PROSE = re.compile(r"```[\s\S]*?```|`[^`\n]+`|https?://\S+")
_SENTENCE_END = re.compile(r"[\n\u3002\uff01\uff1f]+|(?<=[.!?])\s+")


def require_english(
    text: str, *, source_literals: Iterable[str] = (), allow_source_only: bool = False
) -> None:
    unmasked = _NON_PROSE.sub(" ", text)
    prose = unmasked
    for literal in sorted(set(source_literals), key=len, reverse=True):
        if len(literal.strip()) >= 3:
            prose = prose.replace(literal, " ")
    if not allow_source_only and not any(character.isalpha() for character in prose):
        prose = unmasked
    for sentence in _SENTENCE_END.split(prose):
        letters = [character for character in sentence if character.isalpha()]
        if not letters:
            continue
        # Script evidence handles short CJK and other non-Latin text for which
        # the classifier often spreads confidence across related languages.
        non_latin = sum(not name(character, "").startswith("LATIN ") for character in letters)
        if non_latin >= 4 and non_latin * 2 >= len(letters):
            raise NonEnglishResponse("Provider output must be in English")
        language, confidence = _identifier().classify(sentence)
        if language not in {"en", "und", "zxx"} and confidence >= 0.80:
            raise NonEnglishResponse("Provider output must be in English")
