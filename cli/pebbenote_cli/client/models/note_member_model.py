from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import Any, TypeVar, cast
from uuid import UUID

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="NoteMemberModel")


@_attrs_define
class NoteMemberModel:
    """Someone who joined the note through a write link

    Attributes:
        note_member_id (UUID):
        member_name (None | str):
        created_at (datetime.datetime):
    """

    note_member_id: UUID
    member_name: None | str
    created_at: datetime.datetime
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        note_member_id = str(self.note_member_id)

        member_name: None | str
        member_name = self.member_name

        created_at = self.created_at.isoformat()

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "note_member_id": note_member_id,
                "member_name": member_name,
                "created_at": created_at,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        note_member_id = UUID(d.pop("note_member_id"))

        def _parse_member_name(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        member_name = _parse_member_name(d.pop("member_name"))

        created_at = datetime.datetime.fromisoformat(d.pop("created_at"))

        note_member_model = cls(
            note_member_id=note_member_id,
            member_name=member_name,
            created_at=created_at,
        )

        note_member_model.additional_properties = d
        return note_member_model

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
