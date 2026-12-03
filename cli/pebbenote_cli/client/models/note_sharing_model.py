from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

if TYPE_CHECKING:
    from ..models.note_member_model import NoteMemberModel
    from ..models.share_link_model import ShareLinkModel


T = TypeVar("T", bound="NoteSharingModel")


@_attrs_define
class NoteSharingModel:
    """Who the note is shared with: its live links and members

    Attributes:
        links (list[ShareLinkModel]):
        members (list[NoteMemberModel]):
    """

    links: list[ShareLinkModel]
    members: list[NoteMemberModel]
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        links = []
        for links_item_data in self.links:
            links_item = links_item_data.to_dict()
            links.append(links_item)

        members = []
        for members_item_data in self.members:
            members_item = members_item_data.to_dict()
            members.append(members_item)

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "links": links,
                "members": members,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.note_member_model import NoteMemberModel  # noqa: PLC0415
        from ..models.share_link_model import ShareLinkModel  # noqa: PLC0415

        d = dict(src_dict)
        links = []
        _links = d.pop("links")
        for links_item_data in _links:
            links_item = ShareLinkModel.from_dict(links_item_data)

            links.append(links_item)

        members = []
        _members = d.pop("members")
        for members_item_data in _members:
            members_item = NoteMemberModel.from_dict(members_item_data)

            members.append(members_item)

        note_sharing_model = cls(
            links=links,
            members=members,
        )

        note_sharing_model.additional_properties = d
        return note_sharing_model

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
