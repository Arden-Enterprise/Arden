import io

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from arden_ai.domain.pdf_forms import detect_pdf_form


def _pdf(lines: list[str]) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(595, 842)
    resource = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): resource})}
    )
    contents = DecodedStreamObject()
    data = []
    for index, text in enumerate(lines):
        safe = text.replace("(", r"\(").replace(")", r"\)")
        data.append(f"BT /F1 12 Tf 70 {720 - index * 24} Td ({safe}) Tj ET")
    contents.set_data("\n".join(data).encode("ascii"))
    page[NameObject("/Contents")] = writer._add_object(contents)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def test_text_layout_discovers_fields_and_leaves_approval_out() -> None:
    data = _pdf(
        [
            "EQUIPMENT REQUEST FORM",
            'Full name: "[Fill in here]"',
            'Department: "[Fill in here]"',
            'Equipment: "[Fill in here]"',
            'Approved by: "[Fill in here]"',
            "(Signature)",
            'Office reference: "[Fill in here]"',
        ]
    )
    layout = detect_pdf_form(data)
    assert layout is not None
    assert [field.id for field in layout.fields] == ["fullName", "department", "equipment"]
    assert all(field.slots and field.slots[0].x > 70 for field in layout.fields)


def test_document_without_form_heading_has_no_automatic_layout() -> None:
    assert (
        detect_pdf_form(
            _pdf(
                [
                    "SALARY ADJUSTMENT DECISION",
                    'Full name: "[Fill in here]"',
                    'Salary: "[Fill in here]"',
                    'Department: "[Fill in here]"',
                ]
            )
        )
        is None
    )
