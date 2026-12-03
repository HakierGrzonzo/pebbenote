from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..models.share_access import ShareAccess

T = TypeVar("T", bound="SharedNoteModel")


@_attrs_define
class SharedNoteModel:
    """What a link shows of a note, without its id

    Attributes:
        title (str):
        content (str):
        updated_at (datetime.datetime):
        access (ShareAccess):
    """

    title: str
    content: str
    updated_at: datetime.datetime
    access: ShareAccess
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        title = self.title

        content = self.content

        updated_at = self.updated_at.isoformat()

        access = self.access.value

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "title": title,
                "content": content,
                "updated_at": updated_at,
                "access": access,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        title = d.pop("title")

        content = d.pop("content")

        updated_at = datetime.datetime.fromisoformat(d.pop("updated_at"))

        access = ShareAccess(d.pop("access"))

        shared_note_model = cls(
            title=title,
            content=content,
            updated_at=updated_at,
            access=access,
        )

        shared_note_model.additional_properties = d
        return shared_note_model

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
