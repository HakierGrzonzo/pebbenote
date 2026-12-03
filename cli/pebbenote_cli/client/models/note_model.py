from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import Any, TypeVar
from uuid import UUID

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..models.note_access import NoteAccess

T = TypeVar("T", bound="NoteModel")


@_attrs_define
class NoteModel:
    """
    Attributes:
        note_id (UUID):
        content (str):
        title (str):
        is_default (bool):
        updated_at (datetime.datetime):
        version (int):
        access (NoteAccess): What the user may do with a note
    """

    note_id: UUID
    content: str
    title: str
    is_default: bool
    updated_at: datetime.datetime
    version: int
    access: NoteAccess
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        note_id = str(self.note_id)

        content = self.content

        title = self.title

        is_default = self.is_default

        updated_at = self.updated_at.isoformat()

        version = self.version

        access = self.access.value

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "note_id": note_id,
                "content": content,
                "title": title,
                "is_default": is_default,
                "updated_at": updated_at,
                "version": version,
                "access": access,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        note_id = UUID(d.pop("note_id"))

        content = d.pop("content")

        title = d.pop("title")

        is_default = d.pop("is_default")

        updated_at = datetime.datetime.fromisoformat(d.pop("updated_at"))

        version = d.pop("version")

        access = NoteAccess(d.pop("access"))

        note_model = cls(
            note_id=note_id,
            content=content,
            title=title,
            is_default=is_default,
            updated_at=updated_at,
            version=version,
            access=access,
        )

        note_model.additional_properties = d
        return note_model

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
