import io
import re
from typing import Callable, Dict, List, Optional, Tuple


SoilValues = Dict[str, Optional[float]]

ANALYSIS_HEADING_PATTERN = re.compile(r"LABORATORY\s+ANALYSIS", re.IGNORECASE)
INTERPRETATION_PATTERN = re.compile(
    r"LABORATORY\s+ANALYSIS\s+INTERPRETATIONS?|INTERPRETATIONS?",
    re.IGNORECASE,
)
SAMPLE_PH_FALLBACK_PATTERN = re.compile(r"SAMPLE\s+P\s*H", re.IGNORECASE)

LABELED_ROW_PATTERNS = {
    "ph": [r"\b(?:sample\s+)?p\s*h\b", r"\bsoil\s+p\s*h\b", r"\bp\s*h\s+level\b"],
    "P": [r"\bphosphorus\b", r"\bavailable\s+phosphorus\b"],
    "K": [r"\bpotassium\b", r"\bavailable\s+potassium\b"],
}

NITROGEN_ROW_PATTERNS = [r"\bnitrogen\b", r"\bavailable\s+nitrogen\b"]
KEY_VALUE_PATTERNS = {
    "N": [
        r"nitrogen.*?(\d+(?:\.\d+)?)",
        r"available\s+nitrogen.*?(\d+(?:\.\d+)?)",
    ],
    "P": [
        r"phosphorus.*?(\d+(?:\.\d+)?)",
        r"available\s+phosphorus.*?(\d+(?:\.\d+)?)",
    ],
    "K": [
        r"potassium.*?(\d+(?:\.\d+)?)",
        r"available\s+potassium.*?(\d+(?:\.\d+)?)",
    ],
    "ph": [
        r"p\s*h\s+level.*?(\d+(?:\.\d+)?)",
        r"soil\s+p\s*h.*?(\d+(?:\.\d+)?)",
        r"p\s*h.*?(\d+(?:\.\d+)?)",
    ],
}


def _import_pdf_engines() -> List[Tuple[str, Callable[[bytes], str]]]:
    engines: List[Tuple[str, Callable[[bytes], str]]] = []

    try:
        import fitz  # type: ignore

        def read_with_pymupdf(file_bytes: bytes) -> str:
            with fitz.open(stream=file_bytes, filetype="pdf") as pdf:
                return "\n".join(page.get_text("text") for page in pdf)

        engines.append(("PyMuPDF", read_with_pymupdf))
    except Exception:
        pass

    try:
        import pdfplumber  # type: ignore

        def read_with_pdfplumber(file_bytes: bytes) -> str:
            with pdfplumber.open(io.BytesIO(file_bytes)) as pdf:
                return "\n".join((page.extract_text() or "") for page in pdf.pages)

        engines.append(("pdfplumber", read_with_pdfplumber))
    except Exception:
        pass

    return engines


def extract_text_from_pdf(file_bytes: bytes) -> Tuple[str, Optional[str]]:
    engines = _import_pdf_engines()
    if not engines:
        return "", "PyMuPDF or pdfplumber is not installed on the server."

    last_error = None
    for engine_name, reader in engines:
        try:
            text = reader(file_bytes)
            if text and text.strip():
                return text, None
        except Exception as exc:
            last_error = f"{engine_name}: {exc}"

    return "", last_error or "Could not extract text from the PDF."


def _normalize_line(line: str) -> str:
    cleaned = line.replace("|", " ").replace("\t", " ")
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned.strip()


def _normalize_lines(text: str) -> List[str]:
    text = text.replace("\r", "\n")
    return [_normalize_line(line) for line in text.split("\n")]


def _find_section_start(text: str) -> Optional[int]:
    analysis_matches = list(ANALYSIS_HEADING_PATTERN.finditer(text))
    if analysis_matches:
        # PDFs often contain earlier references to the heading inside summaries or
        # interpretation text. We want the last real table heading instead.
        return analysis_matches[-1].start()

    fallback_match = SAMPLE_PH_FALLBACK_PATTERN.search(text)
    if fallback_match:
        return fallback_match.start()

    return None


def _extract_laboratory_analysis_section(text: str) -> str:
    # Preserve line breaks for row parsing while still allowing flexible
    # LABORATORY\s+ANALYSIS matching across merged PDF lines.
    normalized_text = text.replace("\r", "\n")
    normalized_text = re.sub(r"[ \t]+", " ", normalized_text)
    start_index = _find_section_start(normalized_text)
    if start_index is None:
        return ""

    section_text = normalized_text[start_index:]
    stop_match = INTERPRETATION_PATTERN.search(section_text)
    if stop_match:
        section_text = section_text[:stop_match.start()]

    return section_text.strip()


def _is_header_line(line: str) -> bool:
    return (
        re.search(r"\bsample\b", line, re.IGNORECASE) is not None
        and re.search(r"\bp\s*h\b", line, re.IGNORECASE) is not None
        and re.search(r"\bphosphorus\b", line, re.IGNORECASE) is not None
        and re.search(r"\bpotassium\b", line, re.IGNORECASE) is not None
    )


def _extract_numeric_tokens(line: str) -> List[str]:
    return re.findall(r"(?<!\d)(\d+(?:\.\d+)?)(?!\d)", line)


def _parse_sample_table(section_text: str) -> SoilValues:
    # Primary path for compact tables such as:
    # "Sample pH Phosphorus Potassium"
    # "1 5.9 10 34"
    values: SoilValues = {}
    lines = [line for line in _normalize_lines(section_text) if line]

    for index, line in enumerate(lines):
        if not _is_header_line(line):
            continue

        for offset in range(1, 4):
            if index + offset >= len(lines):
                break

            candidate_line = lines[index + offset]
            if _is_header_line(candidate_line):
                continue
            if re.search(r"\binterpretations?\b", candidate_line, re.IGNORECASE):
                break

            numeric_tokens = _extract_numeric_tokens(candidate_line)

            # Expect sample number + pH + P + K. Some PDFs may omit the sample id.
            if len(numeric_tokens) >= 4:
                values["ph"] = float(numeric_tokens[1])
                values["P"] = float(numeric_tokens[2])
                values["K"] = float(numeric_tokens[3])
                return values

            if len(numeric_tokens) == 3:
                values["ph"] = float(numeric_tokens[0])
                values["P"] = float(numeric_tokens[1])
                values["K"] = float(numeric_tokens[2])
                return values

    return values


def _extract_value_from_labeled_row(line: str, label_patterns: List[str]) -> Optional[float]:
    if not any(re.search(pattern, line, re.IGNORECASE) for pattern in label_patterns):
        return None

    numeric_tokens = _extract_numeric_tokens(line)
    if len(numeric_tokens) != 1:
        # Skip lines that look like reference ranges or unrelated summaries.
        return None

    return float(numeric_tokens[0])


def _parse_labeled_rows(section_text: str) -> SoilValues:
    # Fallback path for reports where each analyte appears on its own row.
    values: SoilValues = {}
    lines = [line for line in _normalize_lines(section_text) if line]

    for line in lines:
        if re.search(r"\binterpretations?\b", line, re.IGNORECASE):
            break

        if "ph" not in values:
            ph_value = _extract_value_from_labeled_row(line, LABELED_ROW_PATTERNS["ph"])
            if ph_value is not None:
                values["ph"] = ph_value

        if "P" not in values:
            phosphorus_value = _extract_value_from_labeled_row(line, LABELED_ROW_PATTERNS["P"])
            if phosphorus_value is not None:
                values["P"] = phosphorus_value

        if "K" not in values:
            potassium_value = _extract_value_from_labeled_row(line, LABELED_ROW_PATTERNS["K"])
            if potassium_value is not None:
                values["K"] = potassium_value

        if "N" not in values:
            nitrogen_value = _extract_value_from_labeled_row(line, NITROGEN_ROW_PATTERNS)
            if nitrogen_value is not None:
                values["N"] = nitrogen_value

    return values


def _parse_section_values(section_text: str) -> SoilValues:
    values = _parse_sample_table(section_text)
    if "ph" in values and "P" in values and "K" in values:
        values.setdefault("N", None)
        return values

    labeled_values = _parse_labeled_rows(section_text)
    values.update({key: value for key, value in labeled_values.items() if value is not None})
    values.setdefault("N", None)
    return values


def _extract_key_value_value(text: str, patterns: List[str]) -> Optional[float]:
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE | re.DOTALL)
        if match:
            return float(match.group(1))
    return None


def _normalize_key_value_text(text: str) -> str:
    # Flatten multiline PDF output so label/value pairs remain searchable even
    # when the value is emitted on the next line.
    flattened = text.replace("\r", "\n")
    flattened = re.sub(r"\breference\s+ranges?\b.*?(?=nitrogen|phosphorus|potassium|p\s*h|$)", " ", flattened, flags=re.IGNORECASE | re.DOTALL)
    flattened = re.sub(r"\binterpretations?\b.*", " ", flattened, flags=re.IGNORECASE | re.DOTALL)
    flattened = re.sub(r"\s+", " ", flattened)
    return flattened.strip()


def _parse_key_value_report(text: str) -> SoilValues:
    # Fallback for cleaner PDFs that present each analyte as a simple label/value pair.
    searchable_text = _normalize_key_value_text(text)
    values: SoilValues = {}

    for field_name, patterns in KEY_VALUE_PATTERNS.items():
        values[field_name] = _extract_key_value_value(searchable_text, patterns)

    return values


def parse_soil_report(file_bytes: bytes) -> Tuple[SoilValues, Optional[str]]:
    text, error = extract_text_from_pdf(file_bytes)
    if error:
        return {}, error

    analysis_section = _extract_laboratory_analysis_section(text)
    values: SoilValues = {}

    if analysis_section:
        values = _parse_section_values(analysis_section)

    if not any(values.get(field_name) is not None for field_name in ("ph", "P", "K", "N")):
        values = _parse_key_value_report(text)

    if not any(values.get(field_name) is not None for field_name in ("ph", "P", "K", "N")):
        return {}, "Could not find soil nutrient values in the PDF."

    values.setdefault("N", None)

    return values, None
