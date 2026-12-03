"""
Links to notes and the users who joined them. Row level security lets only
the owner of a note manage them; the callers look the note up with
NoteRepository.get_owned_note first, for a 404 instead of a policy error.
"""

import secrets
from uuid import UUID

from sqlalchemy import Select, update
from sqlalchemy.dialects.postgresql import insert

from pebbenote.db import DbSession
from pebbenote.tables import NoteMember, NoteShare, ShareAccess, utc_now

from .exceptions import InvalidShareLink
from .schemas import NoteMemberModel, ShareLinkModel


def map_link(share: NoteShare) -> ShareLinkModel:
    return ShareLinkModel(
        note_share_id=share.note_share_id,
        access=share.access,
        path=f"/shared/{share.token}",
        created_at=share.created_at,
    )


def map_member(member: NoteMember) -> NoteMemberModel:
    return NoteMemberModel(
        note_member_id=member.note_member_id,
        member_name=member.member_name,
        created_at=member.created_at,
    )


class ShareRepository:
    def __init__(self, session: DbSession) -> None:
        self.session = session

    def _live_links(self, note_id: UUID) -> Select[tuple[NoteShare]]:
        return Select(NoteShare).where(
            NoteShare.note_id == note_id, NoteShare.revoked_at.is_(None)
        )

    def _live_members(self, note_id: UUID) -> Select[tuple[NoteMember]]:
        return Select(NoteMember).where(
            NoteMember.note_id == note_id, NoteMember.removed_at.is_(None)
        )

    async def get_or_create_link(
        self, note_id: UUID, access: ShareAccess
    ) -> ShareLinkModel:
        """
        The live link of the note with that access, made when there is none.
        Clients ask for links again and again, so they get the same one.
        """
        # The partial unique index makes this safe against concurrent requests
        await self.session.execute(
            insert(NoteShare)
            .values(note_id=note_id, access=access, token=secrets.token_urlsafe(32))
            .on_conflict_do_nothing(
                index_elements=[NoteShare.note_id, NoteShare.access],
                index_where=NoteShare.revoked_at.is_(None),
            )
        )
        share = (
            await self.session.execute(
                self._live_links(note_id).where(NoteShare.access == access)
            )
        ).scalar_one()
        return map_link(share)

    async def list_links(self, note_id: UUID) -> list[ShareLinkModel]:
        query = self._live_links(note_id).order_by(NoteShare.access)
        return [map_link(s) for s in (await self.session.execute(query)).scalars()]

    async def list_members(self, note_id: UUID) -> list[NoteMemberModel]:
        query = self._live_members(note_id).order_by(NoteMember.created_at)
        return [map_member(m) for m in (await self.session.execute(query)).scalars()]

    async def revoke_link(self, note_id: UUID, note_share_id: UUID) -> None:
        """The link stops working, who joined through it stays a member"""
        await self.session.execute(
            update(NoteShare)
            .where(
                NoteShare.note_id == note_id,
                NoteShare.note_share_id == note_share_id,
                NoteShare.revoked_at.is_(None),
            )
            .values(revoked_at=utc_now())
        )

    async def remove_member(self, note_id: UUID, note_member_id: UUID) -> None:
        await self.session.execute(
            update(NoteMember)
            .where(
                NoteMember.note_id == note_id,
                NoteMember.note_member_id == note_member_id,
                NoteMember.removed_at.is_(None),
            )
            .values(removed_at=utc_now())
        )

    async def make_private(self, note_id: UUID) -> None:
        """Revokes every link and removes every member"""
        await self.session.execute(
            update(NoteShare)
            .where(NoteShare.note_id == note_id, NoteShare.revoked_at.is_(None))
            .values(revoked_at=utc_now())
        )
        await self.session.execute(
            update(NoteMember)
            .where(NoteMember.note_id == note_id, NoteMember.removed_at.is_(None))
            .values(removed_at=utc_now())
        )

    async def get_link_by_token(self, token: str) -> NoteShare:
        """
        The live link with the token. The session must have the token, see
        db.with_share_token: row level security shows no other link.
        """
        share = (
            await self.session.execute(
                Select(NoteShare).where(
                    NoteShare.token == token, NoteShare.revoked_at.is_(None)
                )
            )
        ).scalar_one_or_none()
        if share is None:
            raise InvalidShareLink
        return share

    async def join(self, share: NoteShare, member_name: str | None) -> None:
        """
        Makes the user a member of the note of a write link. Joining again,
        or the note's own, changes nothing. The session must have the token.
        """
        if share.access != ShareAccess.write:
            raise InvalidShareLink
        await self.session.execute(
            insert(NoteMember)
            .values(
                note_id=share.note_id,
                note_share_id=share.note_share_id,
                member_name=member_name,
            )
            .on_conflict_do_nothing(
                index_elements=[NoteMember.note_id, NoteMember.member],
                index_where=NoteMember.removed_at.is_(None),
            )
        )
