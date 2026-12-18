from datetime import date
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
BusinessType = Literal["salon", "gym", "clinic", "bakery", "restaurant", "other"]
Label = Annotated[str, Field(min_length=1, max_length=160)]
Clock = Annotated[str, Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Window(Model):
    day: int = Field(ge=0, le=6)  # Monday is zero
    start: Clock
    end: Clock

    @model_validator(mode="after")
    def ordered(self):
        if self.end <= self.start:
            raise ValueError("End time must follow start time")
        return self


def web_url(value):
    if value and (urlsplit(value).scheme != "https" or not urlsplit(value).hostname):
        raise ValueError("Enter a full HTTPS URL")
    return value


class Branch(Model):
    id: Key
    name: Label
    address: str = Field(default="", max_length=500)
    phone: str = Field(default="", max_length=40)
    map_url: str = ""
    timezone: str = "Asia/Karachi"
    country: str = Field(default="PK", pattern="^[A-Z]{2}$")
    currency: str = Field(default="PKR", pattern="^[A-Z]{3}$")
    hours: list[Window] = []
    payment: str = ""
    walk_ins: str = ""
    terms: str = ""
    _url = field_validator("map_url")(web_url)

    @field_validator("timezone")
    @classmethod
    def zone(cls, v):
        try:
            ZoneInfo(v)
        except ZoneInfoNotFoundError:
            raise ValueError("Unknown IANA time zone")
        return v


class Shift(Window):
    branch: Key


class Staff(Model):
    id: Key
    name: Label
    branches: list[Key]
    shifts: list[Shift] = []
    breaks: list[Shift] = []
    calendar_id: str = Field(default="", max_length=320)


class Service(Model):
    id: Key
    name: Label
    urdu: str = ""
    aliases: str = ""
    description: str = ""
    price: Decimal = Field(ge=0, le=100000000, decimal_places=3)
    starting_price: bool = False
    duration: int = Field(gt=0, le=720)
    prep: int = Field(default=0, ge=0, le=180)
    cleanup: int = Field(default=0, ge=0, le=180)
    branches: list[Key] = Field(min_length=1)
    staff: list[Key] = Field(min_length=1)
    resource: str = Field(default="", max_length=100)


class ExceptionWindow(Model):
    id: Key
    branch: Key
    staff: str = ""
    date: date
    start: Clock = "00:00"
    end: Clock = "23:59"
    kind: Literal["closed", "open"] = "closed"
    note: str = ""

    @model_validator(mode="after")
    def order(self):
        if self.end <= self.start:
            raise ValueError("End time must follow start time")
        return self


class Knowledge(Model):
    id: Key
    title: Label
    answer: str = Field(min_length=1, max_length=12000)
    kind: Literal["FAQ", "Offer", "Policy"] = "FAQ"
    expires: date | None = None
    branch: str = ""


class Agent(Model):
    greeting: str = Field(default="", max_length=500)
    language: Literal["English", "اردو", "Roman Urdu"] = "English"
    voice: Literal["marin", "cedar", "alloy", "coral"] = "marin"
    chat_provider: Literal["openai", "groq", "gemini"] = "openai"
    chat: bool = True
    browser_voice: bool = False
    callbacks: bool = True
    whatsapp: bool = False
    phone: bool = False
    transcripts_days: int = Field(default=0, ge=0, le=90)
    cancellation_hours: int = Field(default=0, ge=0, le=720)
    lead_minutes: int = Field(default=30, ge=0, le=43200)
    horizon_days: int = Field(default=60, ge=1, le=365)


class Catalog(Model):
    name: Label
    business_type: BusinessType | None = None
    logo: str = ""
    reception: str = ""
    branches: list[Branch] = Field(max_length=100)
    services: list[Service] = Field(default=[], max_length=1500)
    staff: list[Staff] = Field(default=[], max_length=500)
    exceptions: list[ExceptionWindow] = Field(default=[], max_length=10000)
    knowledge: list[Knowledge] = Field(default=[], max_length=2000)
    agent: Agent = Agent()
    _logo = field_validator("logo")(web_url)

    @model_validator(mode="after")
    def links(self):
        for rows in (
            self.branches,
            self.services,
            self.staff,
            self.exceptions,
            self.knowledge,
        ):
            if len({row.id for row in rows}) != len(rows):
                raise ValueError("Identifiers must be unique in each section")
        branches = {x.id: x for x in self.branches}
        staff = {x.id: x for x in self.staff}
        for person in self.staff:
            if not person.branches or set(person.branches) - branches.keys():
                raise ValueError(f"Check branches for {person.name}")
            if any(
                w.branch not in person.branches for w in person.shifts + person.breaks
            ):
                raise ValueError(f"Shift outside assigned branch for {person.name}")
        for s in self.services:
            if set(s.branches) - branches.keys() or set(s.staff) - staff.keys():
                raise ValueError(f"Unknown branch or staff for {s.name}")
            if any(
                not any(b in staff[k].branches for k in s.staff) for b in s.branches
            ):
                raise ValueError(
                    f"Assign a qualified person in each branch for {s.name}"
                )
            if len({branches[b].currency for b in s.branches}) > 1:
                raise ValueError(
                    "Create separate prices for branches with different currencies"
                )
        for e in self.exceptions:
            if e.branch not in branches or (
                e.staff
                and (e.staff not in staff or e.branch not in staff[e.staff].branches)
            ):
                raise ValueError("Check branch and staff on the exception")
        if any(k.branch and k.branch not in branches for k in self.knowledge):
            raise ValueError("Unknown knowledge branch")
        return self
