from enum import StrEnum


class NoteAccess(StrEnum):
    OWNER = "owner"
    READ = "read"
    WRITE = "write"

    def __str__(self) -> str:
        return str(self.value)
