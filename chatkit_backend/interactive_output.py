"""Declarative report controls for the shared sandboxed report renderer."""
from datetime import date
from typing import Annotated, Literal
import json
import re

from pydantic import BaseModel, ConfigDict, Field, ValidationError


class Definition(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


Label = Annotated[str, Field(min_length=1, max_length=80)]
MeasureLabel = Annotated[str, Field(min_length=1, max_length=100)]
Unit = Annotated[str, Field(min_length=1, max_length=30)]
Column = Annotated[int, Field(ge=0, le=9)]
Value = Annotated[float, Field(ge=-1e12, le=1e12, allow_inf_nan=False)]


class Preset(Definition):
    label: Annotated[str, Field(min_length=1, max_length=60)]
    days: int = Field(ge=1, le=366)


class DateFilter(Definition):
    column: Column
    start: str
    end: str
    presets: list[Preset] = Field(default_factory=list, max_length=6)


class Filter(Definition):
    label: Label
    column: Column
    mode: Literal["select", "multiple", "checkbox"]


class Aggregate(Definition):
    op: Literal["count", "sum", "average"]
    column: Column | None = None
    unit: Unit | None = None


class Metric(Aggregate):
    label: MeasureLabel


class Chart(Aggregate):
    title: Annotated[str, Field(min_length=1, max_length=120)]
    type: Literal["bar", "line", "donut"]
    groupBy: Column
    switchable: bool = False


class CalculatorInput(Definition):
    label: Label
    type: Literal["range", "number"]
    min: Value
    max: Value
    step: Value
    value: Value


class Calculation(Definition):
    label: MeasureLabel
    formula: list[Value | str] = Field(min_length=1, max_length=25)
    unit: Unit | None = None


class Interaction(Definition):
    version: Literal[1]
    date: DateFilter | None = None
    filters: list[Filter] = Field(default_factory=list, max_length=5)
    table: bool = False
    metrics: list[Metric] = Field(default_factory=list, max_length=8)
    charts: list[Chart] = Field(default_factory=list, max_length=4)
    inputs: list[CalculatorInput] = Field(default_factory=list, max_length=6)
    calculations: list[Calculation] = Field(default_factory=list, max_length=6)


def iso_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"[1-9]\d{3}-\d{2}-\d{2}", value, flags=re.ASCII):
        return False
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def safe_formula(tokens, input_count, metric_count):
    depth = 0
    for token in tokens:
        if isinstance(token, (int, float)):
            depth += 1
            continue
        ref = re.fullmatch(r"(input|metric):([0-9])", token)
        if ref and int(ref[2]) < (input_count if ref[1] == "input" else metric_count):
            depth += 1
        elif token in ("+", "-", "*", "/") and depth >= 2:
            depth -= 1
        else:
            return False
    return depth == 1


def validated_interaction(definition, table):
    """Return a bounded interaction attached only to existing report data."""
    try:
        if len(json.dumps(definition, ensure_ascii=False, separators=(",", ":"))) > 12000:
            return None
        spec = Interaction.model_validate(definition)
    except (ValidationError, ValueError, TypeError, RecursionError):
        return None
    count = len(table["columns"]) if table else 0
    rows = table["rows"] if table else []
    if spec.table and not table:
        return None
    if spec.date:
        field = spec.date
        if (field.column >= count or not iso_date(field.start) or not iso_date(field.end)
                or field.start > field.end):
            return None
        if any(cell is not None and (not iso_date(cell) or not field.start <= cell <= field.end)
               for cell in (row[field.column] for row in rows)):
            return None
    if any(item.column >= count or not item.label.strip() for item in spec.filters):
        return None
    if any(chart.groupBy >= count or not chart.title.strip() for chart in spec.charts):
        return None
    for item in [*spec.metrics, *spec.charts]:
        if item.op == "count":
            if item.column is not None:
                return None
        elif item.column is None or item.column >= count or any(
                row[item.column] is not None and type(row[item.column]) not in (int, float)
                for row in rows):
            return None
    if any(not field.min <= field.value <= field.max
           or not 0 < field.step <= field.max - field.min for field in spec.inputs):
        return None
    if any(not safe_formula(item.formula, len(spec.inputs), len(spec.metrics)) for item in spec.calculations):
        return None
    if not (spec.table or spec.date or spec.filters or spec.metrics or spec.charts or spec.calculations):
        return None
    return spec.model_dump(mode="json", exclude_none=True)

