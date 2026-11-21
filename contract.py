from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from analysis_rules import METRICS
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Reading(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["metric"]
    source_id: Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
    event_at: datetime
    source_timezone: str
    metric: str
    value: Annotated[float, Field(ge=0, allow_inf_nan=False)]
    samples: Annotated[int, Field(ge=1, le=10000)]

    @model_validator(mode="after")
    def validate_metric_range(self):
        if self.metric not in METRICS:
            raise ValueError("Unknown metric")
        maximum, _ = METRICS[self.metric]
        if maximum is not None and self.value > maximum:
            raise ValueError("Metric above allowed range")
        if self.metric in ("reachable", "service_up", "app_up", "docker_service_up", "auth_failures_30s") and not self.value.is_integer():
            raise ValueError("Expected a whole number")
        return self

    @field_validator("event_at", mode="before")
    @classmethod
    def utc_timestamp(cls, value):
        if not isinstance(value, str) or not value.endswith("Z"):
            raise ValueError("Expected UTC timestamp ending in Z")
        return datetime.fromisoformat(value)

    @field_validator("source_timezone")
    @classmethod
    def valid_timezone(cls, value):
        try:
            ZoneInfo(value)
        except (KeyError, ValueError):
            raise ValueError("Expected IANA timezone") from None
        return value


class Envelope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: Literal[1]
    payload_id: UUID
    records: Annotated[list[Reading], Field(min_length=1, max_length=128)]


class HeartbeatPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    agent_version: Annotated[str, Field(pattern=r"^\d{1,5}\.\d{1,5}\.\d{1,5}$")]
    cpu_pct: Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]
    memory_pct: Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]
    config_status: Literal["ready", "degraded"]
