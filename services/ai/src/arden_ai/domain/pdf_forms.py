"""Find writable fields in an immutable PDF without assigning authority to document text."""

from __future__ import annotations

import io
import re
from typing import Any

import pdfplumber
from pypdf import PdfReader
from pypdf.generic import DictionaryObject

from arden_ai.contracts.indexing import PdfFormLayout

_BLOCKED = re.compile(
    r"signature|approval|approved|reviewer|confirmed by|for (?:hr|office) use|salary|seal", re.I
)
_HEADING = re.compile(r"\b(?:form|letter|application|request)\b|biểu mẫu|đơn ", re.I)
_MARKER = re.compile(
    r'"(?:\[fill in here\]|full name, title|xx)"|'
    r"\[month\]\s+\[dd\],\s*\[yyyy\]|(?:\[dd\]/\[mm\]/\[yyyy\]|dd/mm/yyyy)|"
    r"\[fill in here\]|…{2,}|_{3,}",
    re.I,
)
_CAPS = {"id": "ID", "no": "No."}


def _geometry(line: dict[str, Any], start: int, end: int) -> dict[str, float]:
    chars = [char for char in line["chars"] if char["text"].strip()]
    # pdfplumber inserts layout spaces into line text. Match on visible characters only.
    visible = "".join(char["text"] for char in chars)
    if visible != re.sub(r"\s", "", line["text"]) or len(chars) != len(visible):
        raise ValueError("PDF glyphs do not align with extracted text")
    a = len(re.sub(r"\s", "", line["text"][:start]))
    b = len(re.sub(r"\s", "", line["text"][:end]))
    marks = chars[a:b]
    return {
        "x": round(min(char["x0"] for char in marks), 3),
        "top": round(min(char["top"] for char in marks), 3),
        "right": round(max(char["x1"] for char in marks), 3),
        "bottom": round(max(char["bottom"] for char in marks), 3),
    }


def _id(label: str) -> str:
    normalized = label.lower()
    if re.search(r"(?:phone|telephone|mobile)", normalized):
        return "phone"
    if normalized.startswith("total ") and normalized.endswith(" days"):
        return "totalDays"
    if normalized.startswith("person covering "):
        return "coveringPerson"
    words = re.findall(r"[a-z0-9]+", normalized)
    return (words[0] + "".join(word.capitalize() for word in words[1:]))[:30] if words else ""


def _label(name: str) -> str:
    return " ".join(_CAPS.get(word.lower(), word) for word in name.strip().split())


def _kind(label: str, marker: str) -> str:
    if "yyyy" in marker.lower():
        return "date"
    if re.search(r"\b(?:phone|telephone|mobile)\b", label, re.I):
        return "phone"
    return "number" if marker.lower() == '"xx"' else "text"


def _field(label: str, kind: str, *, required: bool = True) -> dict[str, Any]:
    return {
        "id": _id(label),
        "label": _label(label),
        "kind": kind,
        "maxLength": {"date": 10, "phone": 30, "number": 10}.get(kind, 160),
        "required": required,
    }


def _slot(
    line: dict[str, Any], marker: re.Match[str], page: int, limit: float, *, room: bool = False
) -> dict[str, Any]:
    box = _geometry(line, marker.start(), marker.end())
    erase = box["right"] - box["x"]
    width = (max(limit, box["right"]) if room else box["right"]) - box["x"]
    return {
        "page": page,
        "x": box["x"],
        "top": box["top"],
        "width": round(width, 3),
        "erase": round(erase, 3),
        "height": round(box["bottom"] - box["top"], 3),
    }


def _text_label(text: str, marker: re.Match[str]) -> str | None:
    before = text[: marker.start()].strip()
    if re.fullmatch(r".{2,75}:", before):
        return before[:-1]
    if re.search(r"\beffective from$", before, re.I):
        return "Effective date"
    if re.fullmatch(r"[\w .-]{2,35},", before) and marker.group().lower().startswith("[month]"):
        return "Request date"
    return None


def _static(data: bytes) -> dict[str, Any] | None:
    fields: list[dict[str, Any]] = []
    explicit = 0
    option_group: dict[str, Any] | None = None
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        if not 1 <= len(pdf.pages) <= 5 or any(page.rotation for page in pdf.pages):
            return None
        for number, page in enumerate(pdf.pages):
            lines = page.extract_text_lines()
            if number == 0 and not any(
                _HEADING.search(line["text"]) and line["text"] == line["text"].upper()
                for line in lines
                if line["top"] < page.height / 3
            ):
                return None
            left = min((char["x0"] for line in lines for char in line["chars"]), default=12)
            limit = page.width - max(12, left)
            addressee_slots: list[tuple[str, dict[str, Any]]] = []
            for i, line in enumerate(lines):
                text = line["text"]
                if re.search(
                    r"\(\s*(?:signature|approval)|\b(?:authorized signatory|for office use only)\b",
                    text,
                    re.I,
                ):
                    break
                if _BLOCKED.search(text):
                    option_group = None
                    continue
                addressee = re.fullmatch(r'- Head of ".{2,45}";', text, re.I)
                if addressee:
                    marker = re.search(r'"([^"]+)"', text)
                    if marker:
                        addressee_slots.append(
                            (marker[1].casefold(), _slot(line, marker, number, limit))
                        )
                markers = list(_MARKER.finditer(text))
                if "☐" in text:
                    if option_group is None:
                        if i == 0:
                            continue
                        caption = lines[i - 1]["text"]
                        repeated = re.fullmatch(r"(.+?)\s+\1", caption)
                        caption = repeated[1] if repeated else caption
                        if not re.fullmatch(r"[\w -]{3,40}", caption) or _BLOCKED.search(caption):
                            continue
                        option_group = {
                            **_field(caption, "select"),
                            "options": [],
                            "marks": {},
                        }
                        fields.append(option_group)
                    for option in re.finditer(r"☐\s*([^☐]+)", text):
                        raw = option[1].strip()
                        label = raw.split(":", 1)[0].strip()
                        if not label or label in option_group["marks"] or _BLOCKED.search(label):
                            return None
                        box = _geometry(line, option.start(), option.start() + 1)
                        option_group["options"].append(label)
                        option_group["marks"][label] = {
                            "page": number,
                            "x": box["x"],
                            "top": box["top"],
                        }
                        suffix = _MARKER.search(text, option.start(1), option.end(1))
                        if suffix and ":" in raw:
                            fields.append(
                                {
                                    **_field(f"{label} {option_group['label'].lower()}", "text"),
                                    "when": {"field": option_group["id"], "equals": label},
                                    "slots": [_slot(line, suffix, number, limit, room=True)],
                                }
                            )
                    continue
                option_group = None
                if len(markers) == 2 and re.search(r"\bfrom\b.*\bto\b", text, re.I):
                    subject = text.split(":", 1)[0]
                    for label, marker in zip(
                        (subject + " start date", subject + " end date"), markers, strict=True
                    ):
                        range_field = _field(label, "date")
                        range_field["id"] = "startDate" if marker is markers[0] else "endDate"
                        fields.append(
                            {**range_field, "slots": [_slot(line, marker, number, limit)]}
                        )
                    continue
                if len(markers) != 1:
                    continue
                marker = markers[0]
                label = _text_label(text, marker)
                if label is None or _BLOCKED.search(label):
                    continue
                kind = _kind(label, marker.group())
                room = not text[marker.end() :].strip()
                field = _field(label, kind, required=marker.group().lower() != '"full name, title"')
                fields.append({**field, "slots": [_slot(line, marker, number, limit, room=room)]})
                explicit += "fill in here" in marker.group().lower()
            for label, target in addressee_slots:
                matched: dict[str, Any] | None = next(
                    (
                        item
                        for item in fields
                        if item["label"].casefold() == label and item.get("slots")
                    ),
                    None,
                )
                if matched is not None:
                    matched["slots"].append(target)
    # A heading and several actual applicant placeholders are both needed for automatic enablement.
    return {"version": 1, "fields": fields} if explicit >= 2 else None


def _acroform(raw_fields: dict[str, Any]) -> dict[str, Any] | None:
    fields = []
    labels: set[str] = set()
    for name, item in raw_fields.items():
        label = str(item.get("/TU") or name.rsplit(".", 1)[-1])
        if _BLOCKED.search(label) or _BLOCKED.search(name):
            continue
        flags = int(item.get("/Ff", 0))
        if flags & 1 or item.get("/V"):
            continue
        field_type = item.get("/FT")
        if field_type != "/Tx":
            continue
        field = _field(label, _kind(label, ""), required=bool(flags & 2))
        if field["id"] in labels:
            return None
        labels.add(field["id"])
        fields.append({**field, "acroField": name})
    return {"version": 1, "fields": fields} if fields else None


def detect_pdf_form(data: bytes) -> PdfFormLayout | None:
    try:
        reader = PdfReader(io.BytesIO(data), strict=False)
        if reader.is_encrypted or not 1 <= len(reader.pages) <= 5:
            return None
        acro = reader.root_object.get("/AcroForm")
        acro = acro.get_object() if acro is not None else None
        if isinstance(acro, DictionaryObject) and "/XFA" in acro:
            return None
        raw = reader.get_fields()
        if raw and any(field.get("/FT") == "/Sig" and field.get("/V") for field in raw.values()):
            return None
        layout = _acroform(raw) if raw else _static(data)
        return PdfFormLayout.model_validate(layout) if layout else None
    except Exception:
        # Optional fill metadata must never determine whether a readable PDF can be published.
        return None
